/**
 * An idea that ended by itself, on Home: which one, why, what waits in its account, and the one press that brings it back, the same press as on its own
 * page. It stands there until the money is back or they put it away. The computer and the phone draw it in their own card.
 */
import { useContext, useEffect, useRef, useState, type ComponentType, type JSX, type ReactNode } from 'react';
import { ALONE_LOST, backWords, cameBack, emptyAs, holdingOf, isEmpty, liesIn, settledAs } from '../../base/also-said.ts';
import { aloneAsked } from '../../base/alone-of.ts';
import { NOT_YET } from '../../base/known.ts';
import { usePart } from '../../base/use-live.ts';
import type { EndedIdea } from '../../plug/also.ts';
import { useEnded } from './alone.ts';
import { HouseIs, usePlug, when } from './kit.tsx';
import { cash } from './figure.ts';
import { known } from './trail.ts';

export interface Card {
  readonly Pane: ComponentType<{ className?: string; label: string; children: ReactNode }>;
  readonly Title: ComponentType<{ children: ReactNode; more?: ReactNode }>;
}
/** More than these are one line that leads to all of them. */
const MOST = 2;
const LONGEST = 80;
const nameIn = (name: string): string => (name.length > LONGEST ? `${name.slice(0, LONGEST - 1).trimEnd()}…` : name);
const endedAt = (at: number): string => ` ${new Date(at).toDateString() === new Date().toDateString() ? 'at' : 'on'} ${when(at)}`;
/** What stands in its account, and what still has to happen before that can come back. */
function standsWords(x: EndedIdea): string {
  const lies = liesIn(x),
    money = lies === null ? 'Its balance can’t be read right now.' : `${cash(lies)} is still in its account.`,
    has = holdingOf(x.holds);
  if (x.leaving) return `Its last order is still unconfirmed and may still open a position. ${money}`;
  if (x.closing && x.holds?.length) return `Its position is still being closed. ${money}`;
  if (has) return `It still holds ${has}${x.needsThem ? ', and only your wallet can close that' : ''}. ${money}`;
  return `${has === null ? 'Its position can’t be read right now. ' : ''}${money}`;
}
/** Null: nothing can come back yet, and its own page shows what of it goes on. */
function bringsWords(x: EndedIdea): string | null {
  if (x.closing || x.leaving) return null;
  if (x.needsThem) return 'Close its position and withdraw its balance';
  if (x.holds?.length) return null;
  const lies = liesIn(x);
  return `Withdraw its ${lies === null ? 'balance' : cash(lies)}`;
}

export function EndedIdeas({ Pane, Title }: Card): JSX.Element | null {
  const plug = usePlug(),
    { leave } = useContext(HouseIs),
    { all, unread } = useEnded(plug),
    part = plug.alone,
    settled = part?.settled,
    /** One press at a time, also for two within one picture. */
    going = useRef(false),
    [busy, setBusy] = useState<string | null>(null),
    [said, setSaid] = useState<{ readonly of: EndedIdea; readonly words: string; readonly good: boolean } | null>(null);
  // An account that was seen empty says nothing on a day when it can't be read.
  const empty = known(
    usePart(plug.also ?? NOT_YET, (now: { readonly ended: readonly EndedIdea[] }) => now.ended.filter(isEmpty).map(emptyAs).join(' ')),
  );
  useEffect(() => {
    for (const name of empty?.split(' ') ?? []) if (name) settled?.add(name);
  }, [empty, settled]);

  async function bring(x: EndedIdea): Promise<void> {
    if (!part || going.current) return;
    going.current = true;
    setBusy(x.id);
    setSaid(null);
    const answer = await part.bringBack(x.id, x.needsThem).catch(() => ({ ok: false as const, words: ALONE_LOST }));
    going.current = false;
    setBusy(null);
    setSaid({
      of: x,
      good: answer.ok,
      words: answer.ok ? backWords(answer.amount === null ? null : cash(cameBack(answer.amount)), answer.permission) : answer.words,
    });
  }
  const back = said?.good ? said : null,
    waits = all.filter((x) => x.id !== back?.of.id);
  if (!back && !waits.length)
    return unread ? (
      <Pane className="needs calm" label="Your ideas">
        <Title>Your ideas</Title>
        <p className="words">Whether one of them ended can’t be read right now.</p>
      </Pane>
    ) : null;
  return (
    <>
      {back ? (
        <Pane className="needs calm one-line-pane idea-ended" label="An idea ended">
          <Title
            more={
              <button type="button" className="dim" onClick={() => setSaid(null)}>
                OK
              </button>
            }
          >
            Balance withdrawn
          </Title>
          <div className="one-line-body">
            <p className="one-line-copy" role="status">
              “{nameIn(back.of.name)}”: {back.words}
            </p>
          </div>
        </Pane>
      ) : null}
      {waits.slice(0, MOST).map((x) => {
        const brings = part ? bringsWords(x) : null;
        return (
          <Pane key={x.id} className="needs calm one-line-pane idea-ended" label="An idea ended">
            <Title
              more={
                settled ? (
                  <button
                    type="button"
                    className="dim"
                    disabled={busy === x.id}
                    aria-label={`Dismiss: ${nameIn(x.name)}`}
                    onClick={() => settled.add(settledAs(x))}
                  >
                    Dismiss
                  </button>
                ) : null
              }
            >
              An idea stopped trading
            </Title>
            <div className="one-line-body">
              <p className="one-line-copy">
                “{nameIn(x.name)}” on {x.coin} ended{x.ended === null ? '' : endedAt(x.ended)}. {x.why} {standsWords(x)}
              </p>
              <div className="idea-acts">
                {brings ? (
                  <button
                    type="button"
                    className="press one-line-cta"
                    disabled={busy !== null}
                    aria-busy={busy === x.id}
                    onClick={() => void bring(x)}
                  >
                    {busy === x.id ? 'Waiting for your wallet' : brings}
                  </button>
                ) : null}
                {leave ? (
                  <button
                    type="button"
                    className={`press one-line-cta${brings ? ' quiet' : ''}`}
                    onClick={() => leave({ room: 'lab', part: x.id })}
                  >
                    See what it did
                  </button>
                ) : null}
              </div>
              {said && !said.good && said.of.id === x.id ? (
                <p className="words" role="alert">
                  {said.words}
                </p>
              ) : null}
            </div>
          </Pane>
        );
      })}
      {waits.length > MOST ? (
        <Pane className="needs calm" label="More ideas that ended">
          <Title
            more={
              leave ? (
                <button
                  type="button"
                  className="dim"
                  onClick={() => {
                    aloneAsked.ask();
                    leave({ room: 'lab' });
                  }}
                >
                  See them
                </button>
              ) : null
            }
          >
            {waits.length - MOST === 1 ? 'One more idea ended' : `${waits.length - MOST} more ideas ended`}
          </Title>
          <p className="words">Money waits there too, or can.</p>
        </Pane>
      ) : null}
    </>
  );
}
