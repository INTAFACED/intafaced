/** A card that somebody else pays with. First who that is, then the yes: whoever the name means now is shown before anything is signed. */
import { useState, type JSX } from 'react';
import type { MoreCards, Sharer } from '../../../plug/rooms/card.ts';
import { cash } from '../../columns/figure.ts';
import { useNumber } from '../../columns/number.ts';
import { newDay, newSlot } from './more.tsx';
import { goodMost } from './parts.tsx';

export function Share({
  cards,
  busy,
  off,
  make,
  cancel,
}: {
  cards: MoreCards;
  busy: boolean;
  off: boolean;
  make(card: Parameters<MoreCards['share']>[0]): Promise<void>;
  cancel(): void;
}): JSX.Element {
  const [slot] = useState(newSlot),
    [who, mean] = useState(''),
    [name, call] = useState(''),
    [limit, set] = useState(''),
    [to, found] = useState<Sharer | null>(null),
    [looks, look] = useState(false),
    [bad, say] = useState(''),
    typed = useNumber(limit, set, { group: true }),
    ok = !!who.trim() && !!name.trim() && goodMost(limit);
  async function find(): Promise<void> {
    look(true);
    say('');
    try {
      found(await cards.find(who));
    } catch (e) {
      say(e instanceof Error ? e.message : 'Can’t look up this name right now. Try again in a moment.');
    } finally {
      look(false);
    }
  }
  if (to)
    return (
      <div className="cd-give">
        <dl>
          <div>
            <dt>Pays with it</dt>
            <dd translate="no">@{to.handle.replace(/^@/, '')}</dd>
          </div>
          <div>
            <dt>Card</dt>
            <dd translate="no">{name.trim()}</dd>
          </div>
          <div>
            <dt>
              Per day<small>{newDay()}</small>
            </dt>
            <dd>{cash(limit)}</dd>
          </div>
        </dl>
        {to.changed ? (
          <p className="rk-warn" role="alert">
            {to.changed.what === 'renamed'
              ? `@${to.changed.typed.replace(/^@/, '')} has this name now.`
              : `@${to.handle.replace(/^@/, '')} now belongs to someone else, not the person you know by that name.`}
          </p>
        ) : null}
        <p className="rk-note">Comes out of your wallet. Above the limit you’re asked each time, and no answer is a no.</p>
        <button type="button" className="press" disabled={off} onClick={() => void make({ slot, name: name.trim(), limit, to })}>
          {busy ? 'Sharing card' : 'Share card'}
        </button>
        <button type="button" className="m-copy" disabled={busy} onClick={() => found(null)}>
          Back
        </button>
      </div>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (ok && !off && !looks) void find();
      }}
    >
      <label className="rk-field">
        <span>Who pays with it</span>
        <input
          aria-label="Who pays with it"
          autoFocus={matchMedia('(pointer: fine)').matches}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          maxLength={33}
          placeholder="@name"
          disabled={looks}
          value={who}
          onChange={(e) => mean(e.target.value)}
        />
      </label>
      <label className="rk-field">
        <span>Card name</span>
        <input
          aria-label="Card name"
          autoComplete="off"
          maxLength={40}
          placeholder="Groceries"
          disabled={looks}
          value={name}
          onChange={(e) => call(e.target.value)}
        />
      </label>
      <label className="rk-field">
        <span>Per day · $</span>
        <input
          aria-label="Per day"
          inputMode="decimal"
          autoComplete="off"
          disabled={looks}
          value={typed.value}
          onChange={typed.onChange}
          onBlur={typed.left}
        />
      </label>
      {bad ? (
        <p role="alert" className="rk-warn">
          {bad}
        </p>
      ) : null}
      <button type="submit" className="press" disabled={!ok || off || looks}>
        {looks ? 'Checking name' : 'Continue'}
      </button>
      <button type="button" className="m-copy" disabled={looks} onClick={cancel}>
        Cancel
      </button>
    </form>
  );
}
