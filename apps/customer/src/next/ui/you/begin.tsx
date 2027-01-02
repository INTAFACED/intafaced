/** The money here: that it isn't real, more dollars while everything goes on, a fresh start, and the accounts from before, which can be brought back. */
import { useState, type JSX } from 'react';
import { cmp, isDec, sign } from '../../base/dec.ts';
import { amountOf } from '../../base/command/words.ts';
import type { Dec, Plug } from '../../plug.ts';
import type { Run, RunsAnswer, RunsNow } from '../../plug/runs.ts';
import { day, useKnown, usePlug } from '../columns/kit.tsx';
import { cash, many, whole } from '../columns/figure.ts';
import { gets, makes } from '../columns/cents.ts';
import { useWhy } from '../columns/state.tsx';
import { Mark, Press } from './bits.tsx';
import { Row } from './parts.tsx';

const USUAL: readonly Dec[] = ['1000', '10000', '100000', '1000000'];

/** What stands in an account: its dollars, and its coins by their amount, because they aren't in the dollars. */
const holdsOf = ({ worth, coins }: Run): string =>
  [
    worth === null ? 'Balance unknown right now' : gets(worth),
    ...coins.slice(0, 2).map(({ coin, size }) => `${many(size)} ${coin}`),
    ...(coins.length > 2 ? [`${coins.length - 2} more coins`] : []),
  ].join(' + ');
const ideasOf = ({ withIdeas }: Run): string =>
  !withIdeas ? '' : withIdeas.worth === null ? ', and some of it is with your ideas' : `, ${gets(withIdeas.worth)} of it with your ideas`;
/** In words, because a minus at the end of a line would leave a loss that reads as a gain. */
const madeOf = (made: Dec): string =>
  sign(made) === 0 ? 'made nothing' : `${sign(made) < 0 ? 'lost' : 'made'} ${makes(made).replace(/^[^$]+/, '')}`;
const pastOf = ({ start, began, added, made, open }: Run): string =>
  [
    start === null ? 'A copied account' : `Started with ${cash(start)} on ${day(began)}`,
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
        () => say({ result: 'unanswered', words: 'No response. Check your balance here before you press again.' }),
      )
      .finally(() => work(null));
  };
  return (
    <div className="y-form">
      <p className="y-lead">
        You have <b>{holdsOf(now.now)}</b> here{ideasOf(now.now)}. From us, not real money. Prices are real.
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
        <p className="y-say">Your trades and orders don’t change. It counts as a deposit, not as profit.</p>
        <Press quiet off={!begins || holds !== null || busy !== null} press={() => press('begin', runs.begin(dollars!))}>
          {busy === 'begin' ? 'Starting over…' : begins ? `Start over with ${whole(dollars!)}` : 'Start over'}
        </Press>
        <p className="y-say">
          {holds ??
            (adds && !begins
              ? `A fresh start needs at least ${whole(least)}.`
              : 'This account is archived with its trades and history. You can restore it.')}
        </p>
      </div>
      {now.aside.length ? (
        <>
          <p className="y-lead">Your earlier accounts. Restoring one archives this one.</p>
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
                    label={`Restore the account with ${holdsOf(one)}, archived on ${day(one.since)}`}
                    press={() => press(one.id, runs.back(one.id))}
                  >
                    {busy === one.id ? 'Restoring…' : 'Restore'}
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
