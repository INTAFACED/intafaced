/**
 * Writing to us. They pick what it is about, write, and it goes; every conversation stands under it, and our answer in it. Nobody promised a time, so
 * the page says where the answer will stand and not when.
 */
import { useEffect, useRef, useState, type JSX } from 'react';
import type { About, RestOrder, Talk } from '../../plug/rest.ts';
import { hour, useKnown, usePlug, when } from '../columns/kit.tsx';
import { Why } from '../columns/state.tsx';
import { Mark, Press } from './bits.tsx';
import { Row, type Go } from './parts.tsx';

const ABOUT: readonly (readonly [About['kind'], string])[] = [
  ['account', 'My account'],
  ['trade', 'Trading'],
  ['move', 'Money in or out'],
  ['trick', 'Somebody tricked me'],
  ['something else', 'Something else'],
];
export const STATE: Readonly<Record<Talk['state'], string>> = {
  'waits for us': 'We have it',
  'waits for you': 'We answered',
  solved: 'Solved',
  closed: 'Closed',
};
const LONG = 10_000;
/** What was typed and not sent, for as long as this page lives: a look at something else doesn't cost them their words. Each belongs to one person. */
const drafts = new Map<string, string>();

/** The field and its press. It is wiped only once we have the words. */
function Words({
  to,
  label,
  rows,
  go,
  order,
  sent,
}: {
  /** Whose words, and for which conversation. */ to: string;
  label: string;
  rows: number;
  go: string;
  order(words: string): RestOrder;
  sent(words: string): void;
}): JSX.Element {
  const rest = usePlug().rest,
    box = useRef<HTMLTextAreaElement>(null),
    [busy, setBusy] = useState(false),
    [wrong, setWrong] = useState('');
  const send = (): void => {
    const field = box.current;
    if (busy || !field || !rest?.do) return;
    setBusy(true);
    setWrong('');
    void rest.do(order(field.value)).then((a) => {
      setBusy(false);
      if (a.result !== 'done') return setWrong('words' in a ? a.words : '');
      drafts.delete(to);
      if (box.current) box.current.value = '';
      sent(a.words);
    });
  };
  return (
    <form
      className="y-form"
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
    >
      <label className={`y-field long${wrong ? ' wrong' : ''}`}>
        <span>{label}</span>
        <textarea
          ref={box}
          name="words"
          rows={rows}
          maxLength={LONG}
          defaultValue={drafts.get(to) ?? ''}
          readOnly={busy}
          aria-invalid={wrong ? true : undefined}
          onChange={(e) => void drafts.set(to, e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.repeat) return;
            e.preventDefault();
            send();
          }}
        />
      </label>
      {wrong ? (
        <p className="y-wrong" role="alert">
          {wrong}
        </p>
      ) : null}
      <Press off={busy} press={send}>
        {busy ? 'One moment…' : go}
      </Press>
    </form>
  );
}

export function Talks({ go }: { go: Go }): JSX.Element {
  const { person, rest } = usePlug(),
    me = useKnown(person?.me)?.id,
    all = useKnown(rest?.talks),
    [kind, pick] = useState<About['kind']>('something else'),
    [said, say] = useState('');
  if (!me || !rest?.do) return <Why what="Writing to us" of={[person?.me]} />;
  return (
    <div className="y-talks">
      <p className="y-lead">
        Say what happened and what you expected. Our answer will stand right here: nothing outside the app tells you, and we don’t promise
        when. Never send a password or a recovery phrase.
      </p>
      <div className="y-after" role="radiogroup" aria-label="What it is about">
        {ABOUT.map(([k, words]) => (
          <button key={k} type="button" className="press quiet small" role="radio" aria-checked={kind === k} onClick={() => pick(k)}>
            {words}
          </button>
        ))}
      </div>
      <Words
        to={`${me}:new`}
        label="What you want to tell us"
        rows={6}
        go="Send it to us"
        order={(words) => ({ do: 'ask a person', words, about: { kind, id: null } })}
        sent={say}
      />
      {said ? (
        <p className="y-done" role="status">
          <Mark of="check" />
          <span>{said}</span>
        </p>
      ) : null}
      {all?.length ? (
        <section>
          <h3>Written before</h3>
          <div className="y-rows y-told">
            {all.map((t) => (
              <Row
                key={t.id}
                face={t.state === 'waits for you' ? 'mail' : t.state === 'waits for us' ? 'clock' : 'check'}
                name={t.title}
                more={when(t.at)}
                end={STATE[t.state]}
                press={() => go({ do: 'talk', id: t.id })}
              />
            ))}
          </div>
        </section>
      ) : all ? null : (
        <Why what="What you wrote to us" of={[rest.talks]} />
      )}
    </div>
  );
}

/** One conversation: what they wrote, what we answered, and the field for more. */
export function Conversation({
  id,
  go,
  all,
}: {
  id: string;
  go: Go;
  /** The way to the others, where nothing else leads there. */ all?: boolean;
}): JSX.Element {
  const { person, rest, daily } = usePlug(),
    me = useKnown(person?.me)?.id,
    talks = useKnown(rest?.talks),
    /** Our answer, as the notice that is still new. */ fresh = useKnown(daily?.inbox)?.list.find((m) => m.talk === id && !m.read)?.id,
    lines = useKnown(rest?.lines?.(id)),
    [ends, end] = useState<'?' | 'busy' | ''>(''),
    [wrong, setWrong] = useState(''),
    talk = talks?.find((t) => t.id === id),
    shown = !!talk && !!lines;
  // It stands here in full, so it isn't new any more.
  useEffect(() => {
    if (fresh && shown) void daily?.inbox.mark([fresh]);
  }, [fresh, shown, daily]);
  const anew = (
    <Press quiet press={() => go({ do: 'write us' })}>
      Write to us
    </Press>
  );
  if (talks && !talk)
    return (
      <div className="y-form">
        <p className="y-say">This conversation isn’t in your account.</p>
        {anew}
      </div>
    );
  if (!me || !rest?.do || !talk || !lines) return <Why what="This conversation" of={[person?.me, rest?.talks, rest?.lines?.(id)]} />;
  // The lines are read more often than the list, so they know first that we answered.
  const state = talk.state === 'waits for us' && lines.at(-1)?.by === 'us' ? 'waits for you' : talk.state,
    order: RestOrder = { do: 'close talk', talk: id },
    close = (): void => {
      end('busy');
      setWrong('');
      void rest.do!(order).then((a) => {
        end('');
        if (a.result !== 'done') setWrong('words' in a ? a.words : '');
      });
    };
  return (
    <div className="y-talks">
      {all ? (
        <span className="y-row-acts">
          <button type="button" className="press quiet small" onClick={() => go({ do: 'write us' })}>
            Everything you wrote to us
          </button>
        </span>
      ) : null}
      <ol className="y-talk" aria-label="The conversation" aria-live="polite">
        {lines.map((l) => (
          <li key={l.id} className={l.by === 'us' ? 'us' : ''}>
            <div className="who">
              <b>{l.by === 'us' ? 'INTAFACED' : 'You'}</b>
              <time dateTime={new Date(l.at).toISOString()}>{when(l.at) === hour(l.at) ? hour(l.at) : `${when(l.at)}, ${hour(l.at)}`}</time>
            </div>
            <p dir="auto">{l.words}</p>
          </li>
        ))}
      </ol>
      <p className="y-say" role="status">
        {state === 'waits for us'
          ? 'We have it. The answer will stand here.'
          : state === 'waits for you'
            ? 'We answered. Write back if it isn’t solved.'
            : state === 'solved'
              ? 'This one is solved. Write again, and it opens again.'
              : 'This one is closed.'}
      </p>
      {wrong ? (
        <p className="y-wrong" role="alert">
          {wrong}
        </p>
      ) : null}
      {state === 'closed' ? (
        anew
      ) : (
        <>
          <Words
            to={`${me}:${id}`}
            label="Write more"
            rows={3}
            go="Send"
            order={(words) => ({ do: 'write', talk: id, words })}
            sent={() => undefined}
          />
          {ends ? (
            <div className="y-form">
              <p className="y-say">{rest.before?.(order).takes.join(' ')}</p>
              <span className="y-two">
                <Press off={ends === 'busy'} press={close}>
                  {ends === 'busy' ? 'One moment…' : 'Yes, close it'}
                </Press>
                <Press quiet press={() => end('')}>
                  Leave it open
                </Press>
              </span>
            </div>
          ) : (
            <Press quiet press={() => end('?')}>
              It’s solved, close it
            </Press>
          )}
        </>
      )}
    </div>
  );
}
