// Only reasons supplied by the judgement may propose a price.
import { stopNoun } from '../../base/stop-words';
import { useEffect, useRef, useState } from 'react';
import type { Checked } from '../../night';
import type { Answer, Nights, Reason } from '../../night/answer';
import { Icon } from './art';
import { quantity } from './say';

export function Uncertain({ answer, know }: { answer: Answer; know(): void }) {
  const programs = answer.doubts.some((d) => d.what === 'keys');
  const others = answer.doubts.some((d) => d.what === 'other account');
  if (!programs && !others && !answer.doubts.some((d) => d.words !== answer.line || d.todo)) return null;
  return (
    <section className="band uncertain">
      <h3>
        <Icon of={programs ? 'lock' : 'eye'} />
        {programs ? 'Who can trade' : 'What I can’t see'}
      </h3>
      <div className="explanation">
        {answer.doubts
          .filter((d) => d.words !== answer.line || (d.what !== 'keys' && d.todo))
          .map((d) => (
            <p key={d.id}>
              {d.words !== answer.line && d.words} {d.what !== 'keys' && d.todo}
            </p>
          ))}
        {programs && <p>Only continue if you know which programs can trade this account.</p>}
        {others && <p>Only continue if you know what your sub-accounts hold.</p>}
      </div>
      {(programs || others) && (
        <button type="button" className="primary" onClick={know}>
          I know them
        </button>
      )}
    </section>
  );
}

// If copying is denied, select the exact exchange decimal for manual copy.
function CopyPrice({ price }: { price: string }) {
  const [status, set] = useState<'ready' | 'copied' | 'manual'>('ready');
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (status === 'manual') {
      field.current?.focus();
      field.current?.select();
    }
    if (status === 'copied') {
      const timer = setTimeout(() => set('ready'), 1800);
      return () => clearTimeout(timer);
    }
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(price);
      set('copied');
    } catch {
      set('manual');
    }
  }
  if (status === 'manual')
    return (
      <label className="manual">
        Copy this price
        <input aria-label="Exit price" readOnly ref={field} value={price} onFocus={(e) => e.target.select()} />
      </label>
    );
  return (
    <button className="copy" type="button" onClick={() => void copy()} aria-live="polite">
      <Icon of={status === 'copied' ? 'check' : 'copy'} size={13} />
      {status === 'copied' ? 'Copied' : 'Copy price'}
    </button>
  );
}

export function Repair({ reason: r, line }: { reason: Reason; line: string }) {
  return (
    <div className="fix">
      {r.words !== line && (
        <span>
          <Icon of="info" size={13} />
          {r.words}
        </span>
      )}
      {r.todo && <b>{r.todo}</b>}
      {r.each != null && <span>Each order closes {quantity(r.each)}</span>}
      {r.price != null && <CopyPrice key={r.price} price={r.price} />}
    </div>
  );
}

export function Receipt({
  checked: c,
  nights: n,
  answer: a,
  old,
}: {
  checked: Checked | null;
  nights: Nights | null;
  answer: Answer | null;
  old: boolean;
}) {
  const past =
    n && n.nights.length > 0
      ? `${n.nights.length} × ${n.hours} h`
      : n && n.reading.length === 0
        ? 'Unavailable'
        : a === null || n
          ? 'Reading…'
          : c?.positions === 0
            ? 'Not needed'
            : '—';
  return (
    <section id="receipt">
      {a && !old && a.notes.length > 0 && <p>{a.notes.join(' ')}</p>}
      <details>
        <summary>{a === null ? 'What I’ll check' : c === null ? 'No account reading' : old ? 'Last reading' : 'What I checked'}</summary>
        {c === null && a !== null ? (
          <p>I couldn’t read the account. Check it on Hyperliquid.</p>
        ) : (
          <div className="checks">
            <Fact name="Open positions" value={c?.positions} />
            <Fact
              name={
                a?.rows.some((r) => r.side === 'short')
                  ? `Whole market ${stopNoun('short')}s in time`
                  : `Whole market ${stopNoun('long')}s in time`
              }
              value={c?.stops}
            />
            <Fact name="Orders that can open something" value={c?.opens} />
            <Fact name="Orders in progress" value={c?.works} />
            <Fact name="Order books" value={c && `${c.books} of ${c.positions}`} />
            <Fact name="Programs that can trade" value={c?.managed ? 'Not visible' : c?.programs} />
            <Fact name={n?.noun === 'day' ? 'Past days × hours' : 'Past nights × hours'} value={past} />
          </div>
        )}
      </details>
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
