/**
 * A leader's link, opened in the app: who asks, what a trade costs, and what they will see. Read in seconds, joined with one press. Every amount is
 * worked out from what an order here really carries, to its last digit. The Mac and the phone each lay these pieces out in glass of their own.
 */
import { useState, type JSX, type ReactNode } from 'react';
import { add, cmp, isZero, mul, places } from '../../base/dec.ts';
import { money } from '../../base/format.ts';
import { useLive } from '../../base/use-live.ts';
import { still } from '../../base/known.ts';
import type { Dec, Known, Live, Plug, Who } from '../../plug.ts';
import type { Group, GroupCost } from '../../plug/group.ts';
import { known } from '../columns/trail.ts';
import './group.css';

const NOTHING: Live<never> = still<never>({ is: 'unknown', why: 'Invitations can’t be read right now.' });
const NOBODY: Live<Group | null> = still<Group | null>({ is: 'known', value: null, at: 0 });

/** Every digit an amount has, and never fewer than two after the point. */
export const exactly = (a: Dec): string => `$${money(a, { places: Math.max(2, places(a)) })}`;
export const percentOf = (share: Dec): string => {
  const a = mul(share, '100', 'half-up');
  return `${money(a, { places: places(a) })}%`;
};
export interface Costs {
  readonly exchange: Dec;
  readonly leader: Dec;
  readonly ours: Dec;
  readonly all: Dec;
}
/** What a trade of this many dollars costs, part by part. */
export function costsOf(cost: GroupCost, dollars: Dec): Costs {
  const [exchange, leader, ours] = [cost.exchange, cost.leader, cost.ours].map((share) => mul(share, dollars, 'half-up')) as [
    Dec,
    Dec,
    Dec,
  ];
  return { exchange, leader, ours, all: add(exchange, leader, ours) };
}
/** How the leader is called in a sentence. */
export const leaderOf = (g: Group): string => g.ledBy ?? 'the leader';
const capital = (words: string): string => words.slice(0, 1).toUpperCase() + words.slice(1);

export interface AtInvite {
  readonly code: string;
  readonly said: Known<Group | null>;
  readonly group: Group | null;
  readonly who: Who | null;
  /** They trade in this very group. */
  readonly isIn: boolean;
  /** They trade in another one. */
  readonly other: Group | null;
  readonly busy: boolean;
  readonly no: string | null;
  /** They left this one just now. */
  readonly left: boolean;
  press(): void;
  /** Out of the group they are in, this one or the other. */
  leave(): void;
  again(): void;
}
/** Everything the page knows and does. `enter`: to where an account is made; `start`: to the first trade. */
export function useInvite(plug: Plug, code: string, enter: () => void, start: () => void): AtInvite {
  const part = plug.group,
    said = useLive<Group | null>(part?.invite(code) ?? NOTHING),
    mine = known(useLive(part?.mine ?? NOBODY)),
    who = known(useLive(plug.who)),
    [busy, wait] = useState(false),
    [no, refuse] = useState<string | null>(null),
    [left, goes] = useState(false),
    group = 'value' in said ? said.value : null,
    isIn = !!mine && mine.code === code;
  return {
    code,
    said,
    group,
    who,
    isIn,
    other: mine && !isIn ? mine : null,
    busy,
    no,
    left: left && !isIn,
    leave() {
      if (!part || !mine || busy) return;
      wait(true);
      refuse(null);
      void part
        .leave(mine)
        .then(
          (refused) => (refused ? refuse(refused.words) : goes(isIn)),
          () => refuse('Something stopped on the way. Look whether you are still in before you press again.'),
        )
        .finally(() => wait(false));
    },
    again: () => part?.again(code),
    press() {
      if (!part || !group || busy) return;
      if (isIn) return start();
      if (who?.as === 'visitor') return enter();
      wait(true);
      refuse(null);
      void part
        .join(group)
        .then(
          (refused) => (refused ? refuse(refused.words) : start()),
          () => refuse('Something stopped on the way. Look whether you are in before you press again.'),
        )
        .finally(() => wait(false));
    },
  };
}

const Rows = ({ children }: { children: ReactNode }): JSX.Element => <dl className="gi-rows">{children}</dl>;
const Line = ({ name, of, note, mark }: { name: ReactNode; of: string; note?: string; mark?: string }): JSX.Element => (
  <div className="gi-line">
    <dt>
      {mark ? <i className={`gi-dot ${mark}`} aria-hidden /> : null}
      {name}
      {note ? <small>{note}</small> : null}
    </dt>
    <dd>{of}</dd>
  </div>
);

/** What the leader has from a trade, said only as far as it is so now: without a fee of ours there is nothing to share. */
export const pays = (g: Group): string =>
  isZero(g.cost.leader)
    ? `INTAFACED takes no part of a trade now, so ${leaderOf(g)} gets nothing from yours.`
    : `Whenever you do, ${leaderOf(g)} gets a part of the fee you pay anyway.`;
/** What the same trade costs somebody who is in no group. */
export function without({ cost }: Group, dollars: Dec): string {
  const here = costsOf(cost, dollars).all,
    alone = add(mul(cost.exchange, dollars, 'half-up'), mul(cost.most, dollars, 'half-up'));
  return cmp(here, alone) === 0 ? `Without the group you pay the same ${exactly(here)}.` : `Without the group you pay ${exactly(alone)}.`;
}

export function Asks({ group, isIn }: { group: Group; isIn: boolean }): JSX.Element {
  return (
    <header className="gi-asks">
      <p>{isIn ? 'You trade in' : group.ledBy ? `${group.ledBy} invites you to` : 'You are invited to'}</p>
      <h1>{group.name}</h1>
      <p className="gi-lead">You trade for yourself, with your own money. {pays(group)}</p>
      {isIn ? null : <p className="gi-who">Nobody checks what a leader calls themselves. Join only if you know who sent you the link.</p>}
    </header>
  );
}

const SIZES: readonly Dec[] = ['100', '1000', '10000'];
export function Costs({ group }: { group: Group }): JSX.Element {
  const [size, pick] = useState<Dec>('1000'),
    c = costsOf(group.cost, size),
    wide = (part: Dec): { flexGrow: number } => ({ flexGrow: Number(part) / Number(c.all) || 0 });
  return (
    <>
      <div className="gi-head">
        <h2>What a trade costs</h2>
        <div className="gi-sizes" role="radiogroup" aria-label="Size of the trade">
          {SIZES.map((s) => (
            <button key={s} type="button" role="radio" aria-checked={s === size} onClick={() => pick(s)}>
              ${money(s, { places: 0 })}
            </button>
          ))}
        </div>
      </div>
      <p className="gi-sum">
        <b>{exactly(c.all)}</b>
        <span>each time you buy or sell for ${money(size, { places: 0 })}</span>
      </p>
      <div className="gi-bar" aria-hidden>
        <i className="ex" style={wide(c.exchange)} />
        <i className="le" style={wide(c.leader)} />
        <i className="us" style={wide(c.ours)} />
      </div>
      <Rows>
        <Line mark="ex" name="The exchange" of={exactly(c.exchange)} />
        <Line mark="le" name={leaderOf(group)} of={exactly(c.leader)} />
        <Line mark="us" name="INTAFACED" of={exactly(c.ours)} />
      </Rows>
      <p className="gi-foot">{without(group, size)} An order that waits for its price costs less.</p>
    </>
  );
}

export function Sees({ group }: { group: Group }): JSX.Element {
  const { leader } = costsOf(group.cost, '1000');
  return (
    <>
      <div className="gi-head">
        <h2>What {leaderOf(group)} sees of you</h2>
      </div>
      <div className="gi-seen">
        <span className="gi-face" aria-hidden>
          7
        </span>
        <b>Member 7</b>
        <span>has traded</span>
        <em>about ${money(mul(leader, '100', 'half-up'), { places: 0 })} for them</em>
      </div>
      <p className="gi-never">Never your name, your address, your balance, your coins or any single trade.</p>
      <p className="gi-foot">
        Trades on the exchange are public, without names. In a small group {leaderOf(group)} could still work out which ones are yours.
      </p>
    </>
  );
}

const NEVER = [
  ['Touch your money', 'It stays in your own wallet.'],
  ['Trade for you', 'Every order is yours.'],
  ['Raise what you pay', 'That takes your signature.'],
] as const;
export function Cannot({ group }: { group: Group }): JSX.Element {
  return (
    <>
      <div className="gi-head">
        <h2>What {leaderOf(group)} can’t do</h2>
      </div>
      <ul className="gi-cannot">
        {NEVER.map(([what, why]) => (
          <li key={what}>
            <svg viewBox="0 0 12 12" aria-hidden>
              <path d="M3 3l6 6M9 3l-6 6" />
            </svg>
            <b>{what}</b>
            <span>{why}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** The one press, and what it does. Whoever is in finds the way out right under it. */
export function Join({ at }: { at: AtInvite }): JSX.Element | null {
  const { group, who, isIn, other, busy, no, left } = at;
  if (!group) return null;
  const visitor = who?.as === 'visitor',
    out = isIn ? group : other,
    say = isIn ? 'Trade Bitcoin' : busy && !other ? 'Joining…' : visitor ? `Sign up and join` : `Join ${group.name}`,
    under = isIn
      ? 'Your first ticket opens without leverage.'
      : other
        ? `You trade in ${other.name} now. It’s one group at a time: leave that one to join this one.`
        : left
          ? `You left. ${capital(leaderOf(group))} gets nothing from what you trade from now on.`
          : `One signature: never more than ${percentOf(group.cost.most)} on top of the exchange’s own fee. Leave whenever you like.`;
  return (
    <div className="gi-join">
      <button type="button" className="press" disabled={busy || !who || !!other} onClick={at.press}>
        {say}
      </button>
      <p className={no ? 'gi-no' : undefined} role={no ? 'alert' : 'status'}>
        {no ?? under}
      </p>
      {out ? (
        <button type="button" className="gi-out" disabled={busy} onClick={at.leave}>
          Leave {out.name}
        </button>
      ) : null}
    </div>
  );
}

/** While there is no invitation to draw: it loads, it can't be read, or the link leads nowhere. */
export function NoInvite({ at, home }: { at: AtInvite; home: () => void }): JSX.Element {
  const { said } = at;
  if (said.is === 'loading')
    return (
      <p className="gi-wait" role="status">
        Opening the invitation…
      </p>
    );
  const dead = 'value' in said;
  return (
    <header className="gi-asks" role="status">
      <h1>{dead ? 'This link leads to no group' : 'The invitation can’t be read right now'}</h1>
      <p className="gi-lead">{dead ? 'Ask whoever sent it for the whole link, and open that one.' : said.why}</p>
      <div className="gi-join">
        <button type="button" className="press" onClick={dead ? home : at.again}>
          {dead ? 'Look around' : 'Try again'}
        </button>
      </div>
    </header>
  );
}
