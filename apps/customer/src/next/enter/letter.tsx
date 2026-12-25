/** A letter to Support, for somebody who can't sign in: what they wrote, what came back, and one field for their answer. */
import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import type { GuestLetter } from '../live/door/guest-letter';
import { LETTER_MOST, type Letter } from '../plug/letters';
import { dateWords, timeWords } from '../ui/columns/locale';
import { Mark } from '../ui/columns/mark.tsx';
import './waiting.css';
import './letter.css';

const LOOK_MS = 20_000;
const STANDS: Readonly<Record<Letter['is'], string>> = {
  'with us': 'We have it. The answer comes here.',
  answered: 'We answered. It is your turn.',
  settled: 'It is settled. If you answer, it opens again.',
  over: 'It is over.',
};
const at = (time: number): string =>
  `${dateWords(time, { day: 'numeric', month: 'long' })}, ${timeWords(time, { hour: '2-digit', minute: '2-digit' })}`;

export function LetterPage({ mine }: { mine: GuestLetter }): JSX.Element {
  const [now, stand] = useState<Awaited<ReturnType<GuestLetter['read']>> | null>(null),
    [note, say] = useState<{ words: string; wrong?: boolean } | null>(null),
    [busy, setBusy] = useState(false),
    box = useRef<HTMLTextAreaElement>(null);
  const look = useCallback(
    () =>
      mine.read().then((read) =>
        // What is read already stays while the newest can't be.
        stand((was) => ('why' in read && was && 'letter' in was ? was : read)),
      ),
    [mine],
  );
  useEffect(() => {
    void look();
    const again = setInterval(() => {
      if (document.visibilityState === 'visible') void look();
    }, LOOK_MS);
    return () => clearInterval(again);
  }, [look]);
  const send = (): void => {
    if (busy) return;
    setBusy(true);
    say(null);
    void mine
      .answer(box.current?.value ?? '')
      .then((answer) => {
        if (answer.result === 'done' && box.current) box.current.value = '';
        say({ words: 'words' in answer ? answer.words : '', wrong: answer.result !== 'done' });
        return look();
      })
      .finally(() => setBusy(false));
  };
  const copy = (): void =>
    void navigator.clipboard.writeText(mine.link).then(
      () => say({ words: 'Copied. Keep it where only you can see it.' }),
      () => say({ words: 'This browser didn’t let us copy it.', wrong: true }),
    );
  if (!now || !('letter' in now)) {
    const gone = now && 'gone' in now ? now.gone : null;
    return (
      <main className="waiting">
        <Mark />
        <div role="status">
          <h1>{gone?.title ?? 'Your letter'}</h1>
          <p>{gone?.words ?? (now && 'why' in now ? now.why : 'One moment…')}</p>
        </div>
        {gone ? (
          <button type="button" onClick={() => location.assign(gone.next.to)}>
            {gone.next.words}
          </button>
        ) : now ? (
          <button type="button" onClick={() => void look()}>
            Try again
          </button>
        ) : null}
      </main>
    );
  }
  const { letter, lines } = now;
  return (
    <main className="waiting letter">
      <Mark />
      <div>
        <h1>{letter.title}</h1>
        <p>
          {letter.number}. {STANDS[letter.is]}
        </p>
      </div>
      <ol>
        {[{ id: 'first', by: 'you' as const, words: letter.words, at: letter.at }, ...lines].map((line) => (
          <li key={line.id} data-by={line.by}>
            <small>
              {line.by === 'you' ? 'You' : 'INTAFACED'}, {at(line.at)}
            </small>
            <p>{line.words}</p>
          </li>
        ))}
      </ol>
      {letter.is === 'over' ? null : (
        <label>
          <span>Your answer</span>
          <textarea ref={box} rows={4} maxLength={LETTER_MOST} />
        </label>
      )}
      {note ? <p role={note.wrong ? 'alert' : 'status'}>{note.words}</p> : null}
      <div className="letter-presses">
        {letter.is === 'over' ? null : (
          <button type="button" onClick={send} aria-disabled={busy || undefined}>
            {busy ? 'One moment…' : 'Send it'}
          </button>
        )}
        <button type="button" onClick={copy}>
          Copy the link to this letter
        </button>
      </div>
      <p>Only that link opens this letter again. Whoever has it can read it. It doesn’t sign you in.</p>
    </main>
  );
}
