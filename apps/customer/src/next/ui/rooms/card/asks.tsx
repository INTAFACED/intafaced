/** What waits for their yes: somebody pays with a card that they shared, and it is more than that card pays by itself. */
import { useState, type JSX } from 'react';
import { clockTime } from '../../../../shared/time.ts';
import type { CardAsk } from '../../../plug/rooms/card.ts';
import { cash } from '../../columns/figure.ts';
import { Hold } from '../../glass/hold.tsx';

export function Asks({ all, busy, answer }: { all: readonly CardAsk[]; busy: string | null; answer(ask: CardAsk, yes: boolean): void }) {
  return all.length ? (
    <div className="cd-asks" role="group" aria-label="Waiting for your answer">
      {all.map((ask) => (
        <Ask key={ask.id} ask={ask} busy={busy} answer={(yes) => answer(ask, yes)} />
      ))}
    </div>
  ) : null;
}
function Ask({ ask, busy, answer }: { ask: CardAsk; busy: string | null; answer(yes: boolean): void }): JSX.Element {
  const [said, say] = useState<boolean | null>(null),
    mine = busy === ask.id,
    give = (yes: boolean): void => {
      say(yes);
      answer(yes);
    };
  return (
    <section aria-label={`@${ask.who} asks for ${cash(ask.amount)}`}>
      <h3>
        @{ask.who} asks for {cash(ask.amount)}
      </h3>
      <p translate="no">
        {ask.payee}
        {ask.title && ask.title !== ask.payee ? ` · ${ask.title}` : ''}
      </p>
      <p className="rk-note">
        <span translate="no">{ask.name}</span> · {'answer by'} {clockTime(ask.until)}
      </p>
      <p className="rk-note">Doesn’t count toward the card’s daily limit.</p>
      <div>
        <button type="button" className="m-copy" disabled={!!busy} onClick={() => give(false)}>
          {mine && said === false ? 'Sending' : 'No'}
        </button>
        <Hold thumb off={!!busy} go={() => give(true)}>
          {mine && said ? 'Paying' : `Hold to pay ${cash(ask.amount)}`}
        </Hold>
      </div>
    </section>
  );
}
