/** The engine names every repair and decides when it can offer a ring. */
import { useState } from 'react';
import { Sheet } from './dialog';
import type { Checked } from '../../night';
import type { Answer, Nights, Reason } from '../../night/answer';
import { shortName } from '../../night/sums';
import { Coin, Icon } from './art';
import { price } from './say';

export function Uncertain({ answer, know }: { answer: Answer; know(): void }) {
  const programs = answer.doubts.some((d) => d.what === 'keys');
  const others = answer.doubts.some((d) => d.what === 'other account');
  return (
    <section>
      <div className="section-head">
        <h3>{programs ? 'Who can trade' : 'What I can’t see'}</h3>
        <Icon of={programs ? 'lock' : 'eye'} />
      </div>
      {answer.doubts.map((d) => (
        <p key={d.id}>
          {d.words} {d.what !== 'keys' && d.todo}
        </p>
      ))}
      {(programs || others) && (
        <>
          <p>
            {programs
              ? 'Only continue if you know which programs can trade this account.'
              : 'Only continue if you know what your sub-accounts hold.'}
          </p>
          <button type="button" className="primary full" onClick={know}>
            I know them
          </button>
        </>
      )}
    </section>
  );
}
export function Repairs({ answer, choose }: { answer: Answer; choose(id: string): void }) {
  const [open, show] = useState(false);
  const { why } = answer;
  // Keep the first repairs and any account-wide warning in sight, even on a large account.
  const first = why.filter((reason, i) => i < 2 || reason.market === null || reason.what === 'opens' || reason.what === 'works');
  const item = (reason: Reason) => {
    const name = reason.market && shortName(reason.market);
    const row = answer.rows.find((r) => r.market === reason.market);
    return (
      <div className="fix" key={reason.id}>
        {name ? <Coin name={name} /> : <Icon of={reason.what === 'quiet' ? 'bell' : 'stack'} />}
        <div>
          <b>{reason.words}</b>
          {reason.todo && <p>{reason.todo}</p>}
          {row && reason.price != null && (
            <button
              className="detail"
              type="button"
              onClick={() => {
                show(false);
                choose(row.market);
              }}
            >
              See {name} at {price(reason.price)} <Icon of="right" size={13} />
            </button>
          )}
        </div>
      </div>
    );
  };
  return (
    <section>
      <div className="section-head">
        <h3>Set it where you trade</h3>
        <span>Read only here</span>
      </div>
      {first.map(item)}
      {first.length < why.length && (
        <button type="button" className="secondary full" aria-haspopup="dialog" onClick={() => show(true)}>
          Show all {why.length} repairs
        </button>
      )}
      {open && (
        <Sheet title="All repairs" close={() => show(false)}>
          {why.map(item)}
        </Sheet>
      )}
      {answer.why.some((r) => r.todo !== null) && <p className="footnote">Make the change on Hyperliquid. I see it here at once.</p>}
    </section>
  );
}
export function Offer({
  answer: a,
  clock,
  ring,
  sound,
  note,
}: {
  answer: Answer;
  clock: string;
  ring(): void;
  sound: boolean;
  note: string | null;
}) {
  const quiet = a.why.some((r) => r.what === 'quiet');
  const allowed = a.offer !== null || a.is === 'go' || a.is === 'empty' || quiet;
  return (
    <section className="watch">
      <div className="section-head">
        <h3>Until {clock}</h3>
        <span>{sound ? 'Sound on' : 'Sound off'}</span>
      </div>
      {a.offer !== null && <p>{a.offer}</p>}
      {allowed ? (
        <>
          <p>I can ring only while this page stays open, sound is on and your device stays awake. A ring closes nothing.</p>
          <button type="button" className="secondary full" onClick={ring}>
            <Icon of="bell" />
            {quiet ? 'Turn on sound' : a.offer === null ? 'Keep watch' : a.is === 'not yet' ? 'Ring me instead' : 'Ring me on the way'}
          </button>
        </>
      ) : (
        <p>A ring can’t take the place of what’s missing.</p>
      )}
      {note && (
        <p className="amber" role="alert">
          {note}
        </p>
      )}
    </section>
  );
}
export function Receipt({ checked: c, nights: n, answer: a }: { checked: Checked | null; nights: Nights | null; answer: Answer | null }) {
  const past =
    n && n.nights.length > 0
      ? `${n.nights.length} × ${n.hours} h`
      : n
        ? 'Unavailable'
        : a === null
          ? 'Reading…'
          : c?.positions === 0
            ? 'Not needed'
            : '—';
  return (
    <section id="receipt" className="separator">
      <div className="section-head">
        <h3>{a === null ? 'What I’ll check' : 'What I checked'}</h3>
        <Icon of="eye" />
      </div>
      {c === null && a !== null ? (
        <p>I couldn’t read the account. Check it on Hyperliquid.</p>
      ) : (
        <>
          <Fact name="Open positions" value={c?.positions} />
          <Fact name="Whole market stops in time" value={c?.stops} />
          <Fact name="Orders that can open something" value={c?.opens} />
          <Fact name="Orders in progress" value={c?.works} />
          <Fact name="Order books" value={c && `${c.books} of ${c.positions}`} />
          <Fact name="Programs that can trade" value={c?.managed ? 'Not visible' : c?.programs} />
          <Fact name={n?.noun === 'day' ? 'Past days × hours' : 'Past nights × hours'} value={past} />
        </>
      )}
      {a && a.is !== 'go' && a.notes.length > 0 && <p className="footnote">{a.notes.join(' ')}</p>}
    </section>
  );
}
function Fact({ name, value }: { name: string; value: string | number | null | undefined }) {
  return (
    <div className="kv">
      <span>{name}</span>
      <b>{value ?? '—'}</b>
    </div>
  );
}
