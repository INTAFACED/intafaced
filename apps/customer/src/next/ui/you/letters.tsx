/** Writing to Support: one field and one press. Every letter keeps its answers under it, the newest last, like any conversation. */
import { useEffect, useRef, useState, type JSX } from 'react';
import { LETTER_MOST, type Letter as One, type LetterAbout } from '../../plug/letters.ts';
import type { Answer } from '../../plug/person.ts';
import { hour, useKnown, usePlug, when } from '../columns/kit.tsx';
import { useOn } from '../columns/kept.ts';
import { Why } from '../columns/state.tsx';
import { Press } from './bits.tsx';
import { Row, type Go } from './parts.tsx';

const ABOUT: readonly (readonly [LetterAbout, string])[] = [
  ['trading', 'A trade or an order'],
  ['money', 'Money in or out'],
  ['account', 'My account'],
  ['other', 'Something else'],
];
const IS: Readonly<Record<One['is'], string>> = { 'with us': 'we have it', answered: 'we answered', settled: 'settled', over: 'over' };

/** What is typed stays in the field until it has arrived. While it is sent, nothing can be pressed twice. */
function useSending(): { busy: boolean; wrong: string; send(work: () => Promise<Answer>, then: () => void): void } {
  const [busy, set] = useState(false),
    [wrong, say] = useState(''),
    on = useRef(true),
    now = useRef(false);
  useEffect(() => {
    on.current = true;
    return () => void (on.current = false);
  }, []);
  return {
    busy,
    wrong,
    send(work, then) {
      if (now.current) return;
      now.current = true;
      set(true);
      say('');
      void work()
        .catch((): Answer => ({ result: 'unanswered', words: 'No response. Send it again. It won’t arrive twice.' }))
        .then((a) => {
          now.current = false;
          if (!on.current) return;
          set(false);
          if (a.result === 'done') then();
          else say('words' in a ? a.words : 'That can’t be done here.');
        });
    },
  };
}

export function Letters({ phone = false, go }: { phone?: boolean; go: Go }): JSX.Element {
  const letters = usePlug().person?.letters,
    all = useKnown(letters?.list),
    [about, pick] = useState<LetterAbout | null>(null),
    box = useRef<HTMLTextAreaElement>(null),
    { busy, wrong, send } = useSending(),
    [miss, setMiss] = useState('');
  useOn([], () => {
    if (!phone) box.current?.focus({ preventScroll: true });
  });
  if (!letters) return <p className="y-say">This can’t be done here.</p>;
  const write = (): void => {
    const words = box.current?.value ?? '';
    setMiss(!words.trim() ? 'Write something first.' : about ? '' : 'Choose a topic.');
    if (!words.trim() || !about) return;
    let id: string | undefined;
    send(
      async () => {
        const a = await letters.write(about, words);
        id = a.id;
        return a;
      },
      () => {
        if (box.current) box.current.value = '';
        if (id) go({ do: 'letter', id });
      },
    );
  };
  return (
    <div className="y-form">
      <p className="y-lead">Tell us what happened. Our team reads it and answers here.</p>
      <div className="y-after" role="radiogroup" aria-label="Topic">
        {ABOUT.map(([k, w]) => (
          <button key={k} type="button" className="press quiet small" role="radio" aria-checked={about === k} onClick={() => pick(k)}>
            {w}
          </button>
        ))}
      </div>
      <label className="y-field long">
        <span>What happened</span>
        <textarea ref={box} rows={7} maxLength={LETTER_MOST} />
      </label>
      <p className="y-say">Never include a password, a code or your wallet’s key. We never ask for them.</p>
      {miss || wrong ? (
        <p className="y-wrong" role="alert">
          {miss || wrong}
        </p>
      ) : null}
      <Press off={busy} press={write}>
        {busy ? 'Sending…' : 'Send it'}
      </Press>
      {!all ? (
        <Why what="Your letters" of={[letters.list]} />
      ) : all.length ? (
        <section>
          <h3>Earlier messages</h3>
          <div className="y-rows y-told">
            {all.map((x) => (
              <Row
                key={x.id}
                className={`two${x.is === 'answered' ? ' new' : ''}`}
                face="mail"
                name={x.title}
                more={
                  <>
                    {when(x.at)}, <span data-open>{x.number}</span>
                  </>
                }
                end={IS[x.is]}
                press={() => go({ do: 'letter', id: x.id })}
              />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

/** Asked once it is settled, and never again once they said it. Until it is known whether they did, nothing is asked. */
function Helped({ id, phone }: { id: string; phone: boolean }): JSX.Element | null {
  const letters = usePlug().person!.letters!,
    said = useKnown(letters.rated(id)),
    { busy, wrong, send } = useSending();
  if (said === null) return null;
  if (said !== 'not said') return <p className="y-say">{said === 'helped' ? 'You said this helped.' : 'You said this didn’t help.'}</p>;
  const tell = (helped: boolean): void =>
    send(
      () => letters.rate(id, helped),
      () => undefined,
    );
  return (
    <>
      <div className="y-after" role="group" aria-label="Did this help?">
        <span>Did this help?</span>
        <Press quiet small={!phone} off={busy} press={() => tell(true)}>
          Yes
        </Press>
        <Press quiet small={!phone} off={busy} press={() => tell(false)}>
          No
        </Press>
      </div>
      {wrong ? (
        <p className="y-wrong" role="alert">
          {wrong}
        </p>
      ) : null}
    </>
  );
}

const at = (t: number): string => (when(t) === hour(t) ? hour(t) : `${when(t)}, ${hour(t)}`);
export function Letter({ id, phone = false, go }: { id: string; phone?: boolean; go: Go }): JSX.Element {
  const { person, daily } = usePlug(),
    letters = person?.letters,
    all = useKnown(letters?.list),
    /** Our answer in it, as the notice that is still new. */ fresh = useKnown(daily?.inbox)?.list.find(
      (m) => m.letter === id && !m.read,
    )?.id,
    lines = useKnown(letters?.lines(id)),
    one = all?.find((x) => x.id === id),
    box = useRef<HTMLTextAreaElement>(null),
    end = useRef<HTMLDivElement>(null),
    { busy, wrong, send } = useSending(),
    n = lines?.length ?? 0;
  // The newest answer is what they came for.
  useOn([n], () => {
    if (n) end.current?.scrollIntoView({ block: 'nearest' });
  });
  // It stands here in full, so it isn't new any more.
  useEffect(() => {
    if (fresh && n) void daily?.inbox.mark([fresh]);
  }, [fresh, n, daily]);
  if (!letters || !all) return <Why what="Your letter" of={[letters?.list]} />;
  if (!one)
    return (
      <div className="y-form">
        <p className="y-say">This message isn’t on your account.</p>
        <Press press={() => go({ do: 'letters' })}>Write to us</Press>
      </div>
    );
  const said = [{ id: 'first', by: 'you' as const, words: one.words, at: one.at }, ...(lines ?? [])];
  return (
    <div className="y-form">
      <p className="y-lead">
        {/* It is a name and no amount: it stays when amounts are hidden. */}
        <span data-open>{one.number}</span>.{' '}
        {one.is === 'with us'
          ? 'Received. We answer here.'
          : one.is === 'answered'
            ? 'We answered. Your reply is next.'
            : one.is === 'settled'
              ? 'Resolved. A reply reopens it.'
              : 'Closed.'}
      </p>
      <ol className="y-lines">
        {said.map((x) => (
          <li key={x.id} className={x.by}>
            <small>
              {x.by === 'you' ? 'You' : 'INTAFACED'}, {at(x.at)}
            </small>
            <p>{x.words}</p>
          </li>
        ))}
      </ol>
      {lines ? null : <Why what="Conversation" of={[letters.lines(id)]} />}
      <div ref={end} />
      {one.is === 'settled' || one.is === 'over' ? <Helped id={id} phone={phone} /> : null}
      {one.is === 'over' ? (
        <Press quiet press={() => go({ do: 'letters' })}>
          Write a new one
        </Press>
      ) : (
        <>
          <label className="y-field long">
            <span>Your answer</span>
            <textarea ref={box} rows={phone ? 3 : 4} maxLength={LETTER_MOST} />
          </label>
          {wrong ? (
            <p className="y-wrong" role="alert">
              {wrong}
            </p>
          ) : null}
          <Press
            off={busy}
            press={() =>
              send(
                () => letters.answer(id, box.current?.value ?? ''),
                () => {
                  if (box.current) box.current.value = '';
                },
              )
            }
          >
            {busy ? 'One moment…' : 'Send it'}
          </Press>
          <Press
            quiet
            off={busy}
            press={() =>
              send(
                () => letters.settle(id),
                () => undefined,
              )
            }
          >
            Mark as resolved
          </Press>
        </>
      )}
    </div>
  );
}
