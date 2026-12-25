/** What a link in a mail opens: one question, one press, and what came of it. */
import { useEffect, useRef, useState, type JSX } from 'react';
import type { MailLink, Says } from '../live/door/mail-links';
import { Mark } from '../ui/columns/mark.tsx';
import './waiting.css';

export function FromMail({ link }: { link: MailLink }): JSX.Element {
  const [over, end] = useState<Says | null>(link.dead),
    [busy, setBusy] = useState(false),
    [wrong, setWrong] = useState<string | null>(null),
    title = useRef<HTMLHeadingElement>(null),
    { title: name, words } = over ?? link;
  // The button they pressed is gone then: a screen reader goes on with what came of it.
  useEffect(() => {
    if (over) title.current?.focus();
  }, [over]);
  const press = (): void => {
    if (busy) return;
    setBusy(true);
    setWrong(null);
    void link
      .press()
      .then(
        (it) => ('opens' in it ? location.assign(it.opens) : 'again' in it ? setWrong(it.again) : end(it)),
        () => setWrong('That didn’t work, and nothing was sent. Press again.'),
      )
      .finally(() => setBusy(false));
  };
  return (
    <main className="waiting">
      <Mark />
      <div>
        <h1 ref={title} tabIndex={-1}>
          {name}
        </h1>
        <p>{words}</p>
      </div>
      {wrong ? <p role="alert">{wrong}</p> : null}
      {over ? (
        <button type="button" onClick={() => location.assign(over.next.to)}>
          {over.next.words}
        </button>
      ) : (
        <button type="button" onClick={press} aria-disabled={busy || undefined}>
          {busy ? 'One moment…' : link.act}
        </button>
      )}
    </main>
  );
}
