/** The money here: that it isn't real, more dollars while everything goes on, a fresh start, and the accounts from before, which can be brought back. */
import { useState, type JSX } from 'react';
import { cmp, isDec, sign } from '../../base/dec.ts';
import { amountOf } from '../../base/command/words.ts';
import type { Dec, Plug } from '../../plug.ts';
import type { Run, RunsAnswer, RunsNow } from '../../plug/runs.ts';
import { cash, day, many, useKnown, usePlug, whole } from '../columns/kit.tsx';
import { gets, makes } from '../columns/cents.ts';
import { useWhy } from '../columns/state.tsx';
import { Mark, Press } from './bits.tsx';
import { Row } from './parts.tsx';

const USUAL: readonly Dec[] = ['1000', '10000', '100000', '1000000'];

/** What stands in an account: its dollars, and its coins by their amount, because they aren't in the dollars. */
const holdsOf = ({ worth, coins }: Run): string =>
  [
    worth === null ? 'Dollars not known now' : gets(worth),
    ...coins.slice(0, 2).map(({ coin, size }) => `${many(size)} ${coin}`),
    ...(coins.length > 2 ? [`${coins.length - 2} more coins`] : []),
  ].join(' + ');
const ideasOf = ({ withIdeas }: Run): string =>
  !withIdeas
    ? ''
    : withIdeas.worth === null
      ? ', and some of it is with ideas that trade by themselves'
      : `, ${gets(withIdeas.worth)} of it with ideas that trade by themselves`;
/** In words, because a minus at the end of a line would leave a loss that reads as a gain. */
const madeOf = (made: Dec): string =>
  sign(made) === 0 ? 'made nothing' : `${sign(made) < 0 ? 'lost' : 'made'} ${makes(made).replace(/^[^$]+/, '')}`;
const pastOf = ({ start, began, added, made, open }: Run): string =>
  [
    start === null ? 'A copied account' : `Began with ${cash(start)} on ${day(began)}`,
    ...(sign(added) > 0 ? [`got ${cash(added)} more`] : []),
    ...(made === null ? [] : [madeOf(made)]),
    ...(open > 0 ? [open === 1 ? 'one open trade that stands still' : `${open} open trades that stand still`] : []),
  ].join(', ');

export function Begin(): JSX.Element {
  const { runs } = usePlug(),
    now = useKnown(runs?.now),
    why = useWhy('Your money here', runs?.now);
  // `why` is there while it is read and when it can't be. Without one it was read, and there is no such thing here.
  if (!runs || !now) return <p className="y-say">{(runs && why) || 'This can’t be done here.'}</p>;
  return <Runs runs={runs} now={now} />;
}

function Runs({ runs, now }: { runs: NonNullable<Plug['runs']>; now: RunsNow }): JSX.Element {
  const [text, type] = useState(''),
    [chosen, choose] = useState<Dec>(now.least),
    [busy, work] = useState<string | null>(null),
    [said, say] = useState<RunsAnswer | null>(null),
    { add, least, most, holds } = now,
    typed = text.trim() ? amountOf(text) : null,
    dollars = text.trim() ? typed : chosen,
    /** Whole dollars that lie in there. */
    fits = (from: Dec, to: Dec) =>
      dollars !== null && isDec(dollars) && !dollars.includes('.') && cmp(dollars, from) >= 0 && cmp(dollars, to) <= 0,
    [adds, begins] = [fits(add.least, add.most), fits(least, most)],
    wrong = text.trim() !== '' && !adds && !begins;
  const press = (id: string, send: Promise<RunsAnswer>): void => {
    work(id);
    say(null);
    void send
      .then(
        (answer) => {
          say(answer);
          if (answer.result === 'done') type('');
        },
        () => say({ result: 'unanswered', words: 'No answer came. Look at what stands here before you press it once more.' }),
      )
      .finally(() => work(null));
  };
  return (
    <div className="y-form">
      <p className="y-lead">
        You have <b>{holdsOf(now.now)}</b> here{ideasOf(now.now)}. It came from us, to trade with at real prices. It isn’t real money.
      </p>
      {said ? (
        <p className={said.result === 'done' ? 'y-done' : 'y-wrong'} role={said.result === 'done' ? 'status' : 'alert'}>
          {said.result === 'done' ? <Mark of="check" /> : null}
          {said.words}
        </p>
      ) : null}
      {/* With their amounts hidden they still read what they choose here. */}
      <div className="y-form" data-open="">
        <div className="y-after" role="radiogroup" aria-label="How much">
          {USUAL.map((x) => (
            <button
              key={x}
              type="button"
              className="press quiet small"
              role="radio"
              aria-checked={!text.trim() && x === chosen}
              onClick={() => {
                type('');
                choose(x);
              }}
            >
              {whole(x)}
            </button>
          ))}
        </div>
        <label className={`y-field${wrong ? ' wrong' : ''}`}>
          <span>Another amount</span>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="off"
            spellCheck={false}
            placeholder={`${whole(add.least)} to ${whole(add.most)}`}
            value={text}
            aria-invalid={wrong || undefined}
            onChange={(e) => type(e.target.value)}
          />
        </label>
        {wrong ? (
          <p className="y-wrong" role="alert">
            Whole dollars, from {whole(add.least)} to {whole(add.most)}.
          </p>
        ) : null}
        <Press off={!adds || busy !== null} press={() => press('add', runs.add(dollars!))}>
          {busy === 'add' ? 'Adding…' : adds ? `Add ${whole(dollars!)}` : 'Add'}
        </Press>
        <p className="y-say">Your trades and orders stay as they are. It counts as money added, not as profit.</p>
        <Press quiet off={!begins || holds !== null || busy !== null} press={() => press('begin', runs.begin(dollars!))}>
          {busy === 'begin' ? 'Beginning again…' : begins ? `Begin again with ${whole(dollars!)}` : 'Begin again'}
        </Press>
        <p className="y-say">
          {holds ??
            (adds && !begins
              ? `A fresh start begins with ${whole(least)} at least.`
              : 'This account is put aside with its trades and its history, and you can bring it back.')}
        </p>
      </div>
      {now.aside.length ? (
        <>
          <p className="y-lead">Your accounts from before. Bringing one back puts this one aside.</p>
          <div className="y-rows y-told">
            {now.aside.map((one) => (
              <Row
                key={one.id}
                className="two"
                face="clock"
                name={holdsOf(one)}
                more={pastOf(one)}
                end={
                  <Press
                    quiet
                    small
                    off={holds !== null || busy !== null}
                    label={`Bring back the account with ${holdsOf(one)}, put aside on ${day(one.since)}`}
                    press={() => press(one.id, runs.back(one.id))}
                  >
                    {busy === one.id ? 'Bringing it back…' : 'Bring back'}
                  </Press>
                }
              />
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}
