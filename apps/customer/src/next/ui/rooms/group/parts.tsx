/**
 * A leader's link, opened in the app: who asks, what a trade costs, and what they will see. Read in seconds, joined with one press. Every amount is
 * worked out from what an order here really carries, to its last digit. The laptop and the phone each lay these pieces out in glass of their own.
 */
import { useContext, useEffect, useState, type JSX, type ReactNode } from 'react';
import { usd } from '../../../base/cents.ts';
import { add, cmp, isZero, mul, places } from '../../../base/dec.ts';
import { money } from '../../../base/format.ts';
import { still } from '../../../base/known.ts';
import { useLive, usePart } from '../../../base/use-live.ts';
import type { Dec, Known, Live, Who } from '../../../plug.ts';
import type { Group, GroupCost, GroupPart, LedGroup } from '../../../plug/rooms/group.ts';
import { PickLanguage } from '../../../speech/app/pick.tsx';
import { gets } from '../../columns/cents.ts';
import { HouseIs } from '../../columns/kit.tsx';
import { useSimulated } from '../../columns/simulated.tsx';
import { known, type Page } from '../../columns/trail.ts';
import { percentOf } from '../family.tsx';
import type { ScreenProps } from '../screen.ts';
import './group.css';

const NO_LINK: Live<Group | null> = still<Group | null>({ is: 'known', value: null, at: 0 });

/** Every digit an amount has, and never fewer than two after the point. */
export const exactly = (a: Dec): string => usd(a, { places: Math.max(2, places(a)) });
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
  readonly code: string | null;
  /** The groups they lead. Null: nobody can say yet. */
  readonly led: readonly LedGroup[] | null;
  /** They lead this very one. */
  readonly leads: boolean;
  readonly said: Known<Group | null>;
  /** The group they are in, as far as anybody could say. */
  readonly mine: Known<Group | null>;
  readonly group: Group | null;
  readonly who: Who | null;
  /** They trade in this very group. */
  readonly isIn: boolean;
  /** They are in, and its leader changed the terms since: theirs stay the old ones until they say yes. */
  readonly newer: boolean;
  /** They trade in another one. */
  readonly other: Group | null;
  readonly busy: boolean;
  readonly no: string | null;
  /** They left this one just now. */
  readonly left: boolean;
  press(): void;
  /** What they can trade with now. Null: nothing, or nobody knows yet. */
  readonly free: Dec | null;
  /** That money isn't real. */
  readonly simulated: boolean;
  /** To the first trade. */
  start(): void;
  /** To every other market. */
  others(): void;
  /** Out of the group they are in, this one or the other. */
  leave(): void;
  again(): void;
}
/** The first trade: Bitcoin, without leverage, and nothing filled in. */
export const FIRST: Page = { k: 'trade', id: 'BTC', market: 'BTC-PERP', side: 'long', lever: 1 };
/** Everything the page knows and does. */
export function useInvite(
  { engine: part, plug, at, door }: ScreenProps<GroupPart>,
  { start, others }: { start: () => void; others: () => void },
): AtInvite {
  const house = useContext(HouseIs),
    theirs = useLive(part.mine),
    mine = known(theirs),
    kept = known(useLive(part.invited)),
    led = known(useLive(part.led)),
    code = at || mine?.code || kept || led?.[0]?.code || null,
    said = useLive<Group | null>(code ? part.invite(code) : NO_LINK),
    who = known(useLive(plug.who)),
    free = known(usePart(plug.account, (a) => a.free)),
    simulated = useSimulated(plug),
    [busy, wait] = useState(false),
    [no, refuse] = useState<string | null>(null),
    [left, goes] = useState(false),
    linked = 'value' in said ? said.value : null,
    isIn = !!mine && mine.code === code,
    newer = isIn && !!linked && linked.version > mine.version,
    group = isIn && !newer ? mine : linked,
    user = who?.as,
    real = !!linked;
  // Whoever signs up by a code in another tab, or comes back tomorrow, finds it again.
  useEffect(() => {
    if (at && real && user && !isIn) part.opens(at);
  }, [part, at, real, user, isIn]);
  return {
    code,
    led,
    leads: led?.some((one) => one.code === code) === true,
    said,
    mine: theirs,
    group,
    who,
    isIn,
    newer,
    other: mine && !isIn ? mine : null,
    busy,
    no,
    left: left && !isIn,
    free: free !== null && cmp(free, '0') > 0 ? free : null,
    simulated,
    start,
    others,
    leave() {
      if (!mine || busy) return;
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
    again: () => part.again(code),
    press() {
      if (!group || busy) return;
      if (isIn && !newer) return start();
      // An account first, and back here after it.
      if (who?.as === 'visitor') return house.leave ? house.leave({ room: 'door', part: 'new' }) : door();
      wait(true);
      refuse(null);
      void part
        .join(group)
        .then(
          (refused) => refused && refuse(refused.words),
          () => refuse('Something stopped on the way. Look whether you are in before you press again.'),
        )
        .finally(() => wait(false));
    },
  };
}

/** Whoever has just joined: that there is money to trade with, and how the first order begins. */
export const joined = ({ free, simulated }: Pick<AtInvite, 'free' | 'simulated'>): string =>
  `You’re in. ${free === null ? '' : `You can use ${gets(free)}${simulated ? ' of simulated funds' : ''}. `}Your first ticket opens without leverage.`;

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

/** What the leader has from a trade, in the amounts of today. Without a fee of ours there is nothing to share. */
export const earns = (g: Group): string =>
  isZero(g.cost.leader)
    ? `INTAFACED takes no part of a trade now, so ${leaderOf(g)} earns nothing from yours.`
    : `${capital(leaderOf(g))} earns ${exactly(mul(g.cost.leader, '1000', 'half-up'))} each time you buy or sell for $1,000.`;
/** What joining agrees to. A wallet we made signs it without asking, so nobody is told to wait for a signature: the most of our fee on any order. Selling a coin can cost more than a trade, so both are said where they differ. */
export function signs({ cost }: Group): string {
  const trade = add(cost.leader, cost.ours);
  return cmp(trade, cost.most) === 0
    ? `You agree to the app fee once: never more than ${percentOf(cost.most)} on top of the exchange’s own fee.`
    : `You agree to the app fee once: ${percentOf(trade)} on a trade like this, and never more than ${percentOf(cost.most)} on any order.`;
}
/** What the same trade costs somebody who is in no group. */
export function without({ cost }: Group, dollars: Dec): string {
  const here = costsOf(cost, dollars).all,
    alone = add(mul(cost.exchange, dollars, 'half-up'), mul(cost.alone, dollars, 'half-up'));
  return cmp(here, alone) === 0 ? `Without the group you pay the same ${exactly(here)}.` : `Without the group you pay ${exactly(alone)}.`;
}

const shortened = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;
/** `newer`: the leader changed the terms and this member trades on the old ones until they agree, so what stands here is what they are asked. */
export function Asks({ group, isIn, newer }: { group: Group; isIn: boolean; newer: boolean }): JSX.Element {
  return (
    <header className="gi-asks">
      <p>{isIn ? 'You trade in' : group.ledBy ? `${group.ledBy} invites you to` : 'You are invited to'}</p>
      <h2>{group.name}</h2>
      <p className="gi-lead">You trade for yourself, from your own wallet. {newer ? `New terms: ${earns(group)}` : earns(group)}</p>
      <p className="gi-who">
        Led by wallet <span title={group.leader}>{group.ledBy ? shortened(group.leader) : group.leader}</span>.
        {isIn ? null : ' INTAFACED hasn’t checked the name. Join only if you know who sent you the link.'}
      </p>
    </header>
  );
}

const SIZES: readonly Dec[] = ['100', '1000', '10000'];
export function Costs({ group, newer }: { group: Group; newer: boolean }): JSX.Element {
  const [size, pick] = useState<Dec>('1000'),
    c = costsOf(group.cost, size),
    wide = (part: Dec): { flexGrow: number } => ({ flexGrow: Number(part) / Number(c.all) || 0 });
  return (
    <>
      <div className="gi-head">
        <h2>{newer ? 'What a trade costs on the new terms' : 'What a trade costs'}</h2>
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
  ['Raise what you pay', 'New terms need your yes.'],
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
  const { group, who, isIn, newer, other, busy, no, left } = at;
  if (!group) return null;
  const visitor = who?.as === 'visitor',
    out = isIn ? group : other,
    say = newer
      ? busy
        ? 'Agreeing…'
        : 'Agree to the new terms'
      : isIn
        ? 'Trade Bitcoin'
        : busy && !other
          ? 'Joining…'
          : visitor
            ? 'Create an account to join'
            : `Join ${group.name}`,
    under = newer
      ? 'The leader changed what a trade pays them. Your old terms stay until you agree.'
      : isIn
        ? joined(at)
        : other
          ? `You trade in ${other.name} now. It’s one group at a time: leave that one to join this one.`
          : left
            ? `You left. ${capital(leaderOf(group))} gets nothing from what you trade from now on.`
            : visitor
              ? 'You come back to this page after it.'
              : `${signs(group)} Leave whenever you like.`;
  return (
    <div className="gi-join">
      <button type="button" className="press" disabled={busy || !who || !!other} onClick={at.press}>
        {say}
      </button>
      <p className={no ? 'gi-no' : undefined} role={no ? 'alert' : 'status'}>
        {no ?? under}
      </p>
      {isIn && !newer ? (
        <button type="button" className="gi-out" disabled={busy} onClick={at.others}>
          Choose another market
        </button>
      ) : null}
      {newer ? (
        <button type="button" className="gi-out" disabled={busy} onClick={at.start}>
          Trade Bitcoin on the old terms
        </button>
      ) : null}
      {out ? (
        <button type="button" className="gi-out" disabled={busy} onClick={at.leave}>
          Leave {out.name}
        </button>
      ) : null}
      {who?.as === 'person' ? null : <PickLanguage />}
    </div>
  );
}

/** While there is no invitation to draw: it loads, it can't be read, the link leads nowhere, or nobody invited them. */
export function NoInvite({ at, home, children }: { at: AtInvite; home: () => void; children?: ReactNode }): JSX.Element {
  const { code } = at,
    said = code ? at.said : at.mine,
    // Whose wallet is closed here can't be told a group, nor that they have none.
    opens = !code && !('value' in said) && at.who?.next?.wallet ? at.who.next : null;
  if (opens)
    return (
      <header className="gi-asks" role="status">
        <h2>Open your wallet to see your trading group</h2>
        {at.who?.blocked ? <p className="gi-lead">{at.who.blocked}</p> : null}
        <div className="gi-join">
          <button type="button" className="press" onClick={() => void opens.start()}>
            {opens.words}
          </button>
        </div>
      </header>
    );
  if (said.is === 'loading')
    return (
      <p className="gi-wait" role="status">
        {code ? 'Opening the invitation…' : 'Opening your trading group…'}
      </p>
    );
  const dead = 'value' in said;
  return (
    <>
      <header className="gi-asks" role="status">
        <h2>
          {dead
            ? code
              ? 'This link leads to no group'
              : 'You are in no trading group'
            : code
              ? 'The invitation can’t be read right now'
              : 'Your trading group can’t be read right now'}
        </h2>
        <p className="gi-lead">
          {!dead ? said.why : code ? 'Ask whoever sent it for the whole link, and open that one.' : 'A leader’s link leads into one.'}
        </p>
        <div className="gi-join">
          <button type="button" className="press" onClick={dead ? home : at.again}>
            {dead ? 'Look around' : 'Try again'}
          </button>
        </div>
      </header>
      {dead && !code ? children : null}
    </>
  );
}
