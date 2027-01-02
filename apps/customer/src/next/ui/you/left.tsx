/** What a freeze leaves, once for the laptop and the phone: before the press what no freeze can stop, and afterwards the whole answer. */
import { dayDate, clockTime } from '../../../shared/time.ts';
import { Fragment, useCallback, useContext, useEffect, useState, type JSX } from 'react';
import type { Known, Plug } from '../../plug.ts';
import { still, NOT_YET } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import type { PaydayPlan } from '../../plug/payday.ts';
import type { CardPart } from '../../plug/rooms/card.ts';
import type { PayPart } from '../../plug/rooms/pay.ts';
import type { SavingsPart } from '../../plug/rooms/savings.ts';
import { HouseIs, useOpen, usePlug } from '../columns/kit.tsx';
import { useAsked, useOne } from '../rooms/family.tsx';
import { Mark } from './bits.tsx';
import { Order } from './kept/order.tsx';
import { Row } from './parts.tsx';
import { short } from '../pay/words.ts';
import { leftOf, listed, loanOf, type Left, type LeftLine, type Missed, type Stop } from './left.ts';

/** The engine of another room, where that is offered. Null: it isn't there yet, or didn't load. */
function useRoom<T>(plug: Plug, name: string, wanted: boolean): { offered: boolean | null; part: T | null; lost: boolean } {
  const { more } = plug,
    rooms = useLive((wanted && more?.rooms) || NOT_YET),
    offered = !more || !wanted ? false : 'value' in rooms ? rooms.value.some((one) => one.name === name) : null,
    [part, set] = useState<T | null>(null),
    [lost, lose] = useState(false);
  useEffect(() => {
    if (!offered || !more) return;
    let gone = false;
    more.part(name).then(
      (it) => !gone && set(it as T),
      () => !gone && lose(true),
    );
    return () => {
      gone = true;
    };
  }, [offered, more, name]);
  return { offered, part, lost: lost || rooms.is === 'unknown' };
}
const LOST = still<never>({ is: 'unknown', why: '' });
/** What was read of it still counts, and may not be all. */
const unsure = <T,>(at: Known<T>): Known<T> => ('value' in at ? { is: 'old', value: at.value, at: 0 } : { is: 'unknown', why: '' });
/** Something that is asked for, as something that is read. */
const readOf = <T,>(at: { is: T | null | undefined; lost: number | null }): Known<T> =>
  at.is
    ? { is: at.lost === null ? 'known' : 'old', value: at.is, at: 0 }
    : at.lost === null
      ? { is: 'loading' }
      : { is: 'unknown', why: '' };
/** Where the money of a bill goes back to: where their dollars live. */
const atHome = (bills: Known<PaydayPlan>): boolean => 'value' in bills && bills.value.dollarsIn === 'wallet';
/** `when`: before the press, while it is frozen, or once it is open again. Then only what still waits for a decision is asked for, and nothing else is loaded. */
function useLeft(when: 'before' | 'frozen' | 'after'): Left & { bankAway: boolean; home: boolean; again(): void } {
  const plug = usePlug(),
    frozen = when === 'frozen',
    all = when !== 'after',
    card = useRoom<CardPart>(plug, 'card', all),
    // Bills and bank payments are kept by the same service: where it isn't, there are none of either.
    room = useRoom<PayPart>(plug, 'pay', !!plug.payPlan),
    pay = room.part?.bank,
    savings = useRoom<SavingsPart>(plug, 'savings', frozen),
    saved = useLive(savings.part?.now ?? (savings.lost ? LOST : NOT_YET)),
    cards = useAsked(
      useCallback(async () => (card.part ? card.part.list() : null), [card.part]),
      frozen ? 15_000 : null,
    ),
    approved = useLive(card.part?.approved ?? (card.lost ? LOST : NOT_YET)),
    paid = useLive(plug.pay?.items ?? NOT_YET),
    moves = useLive((all && plug.money?.moves) || NOT_YET),
    bills = useLive(plug.payPlan ?? NOT_YET),
    trades = useLive((all && plug.positions) || NOT_YET),
    places = useLive((all && plug.money?.places) || NOT_YET),
    here = useLive((all && plug.protected?.here) || NOT_YET),
    kept = useLive((all && plug.protected?.accounts) || NOT_YET),
    wallets = useLive((all && plug.person?.wallets) || NOT_YET),
    traders = useLive((all && plug.person?.traders) || NOT_YET),
    alone = useLive((frozen && plug.alone?.now) || NOT_YET),
    sells = useLive((frozen && plug.fromWallet?.here) || NOT_YET),
    orders = useLive((frozen && plug.fromWallet?.items) || NOT_YET),
    ask = when === 'before' ? undefined : plug.person?.leftStanding,
    at = useAsked(
      useCallback(async () => (ask ? ask() : null), [ask]),
      frozen ? 15_000 : null,
    ),
    bank = useAsked(
      useCallback(async () => {
        if (!pay) return null;
        const home = await pay.home();
        // It answers an empty list where there is nothing. Nothing at all is no answer, and may never pass for "no payments".
        if (!home) throw new Error('The bank payments can’t be read.');
        return home;
      }, [pay]),
      frozen ? 15_000 : null,
    );
  const fromWallet = useAsked(
    useCallback(async () => (all && room.part ? room.part.underWay() : null), [all, room.part]),
    frozen ? 15_000 : null,
  );
  // Nobody reads that their card is stopped who never had one. One that is closed can still have a purchase on its way.
  const none = !!cards.is && !cards.is.some((one) => one.status !== 'closed') && 'value' in approved && !approved.value.length;
  const left = leftOf(
    {
      card: card.offered === false || none ? undefined : cards.lost === null ? approved : unsure(approved),
      paid: plug.pay ? paid : undefined,
      underWay: !all || room.offered === false ? undefined : room.lost ? { is: 'unknown', why: '' } : readOf(fromWallet),
      moves: all && plug.money ? moves : undefined,
      bills: plug.payPlan ? bills : undefined,
      bank: room.offered === false ? undefined : room.lost ? { is: 'unknown', why: '' } : readOf(bank),
      standing: ask ? readOf(at) : undefined,
      trades: all ? trades : undefined,
      alone: frozen && plug.alone ? alone : undefined,
      orders: frozen && 'value' in sells && sells.value ? orders : undefined,
      // Only where it is offered: nobody hears of protected money who can't have any.
      kept: all && 'value' in here && here.value ? kept : undefined,
      wallets: all && plug.person ? wallets : undefined,
      // Nobody reads that it can't be told who never opened a wallet to trade with.
      traders: all && ('value' in traders || ('value' in wallets && wallets.value.used !== null)) ? traders : undefined,
      savings: frozen && savings.offered !== false ? saved : undefined,
      loan: all && plug.money ? loanOf(places) : undefined,
    },
    frozen,
  );
  return { ...left, bankAway: bank.is?.unavailable === true, home: atHome(bills), again: () => void bank.again() };
}
/** Stops one that waits, asked once more first. What came of it stands in its place, and never more than the answer said. */
function StopOne({ how, again }: { how: Stop; again: () => void }): JSX.Element {
  const plug = usePlug(),
    [sure, ask] = useState(false),
    [done, tell] = useState(''),
    one = useOne();
  const go = (): void =>
    void one.run('stop', async () => {
      if (how.of === 'paid') {
        const answer = await plug.pay?.act(how.item, how.what);
        if (!answer || !('ok' in answer)) throw new Error(answer?.words ?? 'It isn’t stopped yet. Try again in a moment.');
      } else if (how.of === 'wallet') {
        const answer = await plug.fromWallet?.act(how.order, 'stop');
        if (!answer || !('ok' in answer)) throw new Error(answer?.words ?? 'It isn’t stopped yet. Try again in a moment.');
      } else if (how.of === 'bill') {
        const answer = await plug.editPayday?.(how.edit);
        if (answer && typeof answer === 'object') return tell('It was already paid.');
        if (answer !== true && answer !== 'releasing' && answer !== 'frozen')
          throw new Error('It isn’t stopped yet. Try again in a moment.');
      } else {
        const left = await ((await plug.more?.part('pay')) as PayPart | undefined)?.bank.cancel(how.plan);
        if (!left) throw new Error('It isn’t stopped yet. Try again in a moment.');
        if (left.some((o) => o.plan === how.plan && (o.stage === 'waiting' || o.stage === 'reserved')))
          throw new Error('It isn’t stopped yet. Try again in a moment.');
      }
      tell(how.of === 'paid' || how.of === 'wallet' ? 'Asked to stop' : 'Stopped');
      again();
    });
  if (done)
    return (
      <small className="end" role="status">
        {done}
      </small>
    );
  return (
    <span className="y-row-acts">
      {one.bad ? <small role="alert">{one.bad}</small> : null}
      {sure ? (
        <>
          <button type="button" className="press quiet small" disabled={!!one.busy} onClick={() => ask(false)}>
            Keep it
          </button>
          <button type="button" className="press quiet small" disabled={!!one.busy} onClick={go}>
            {one.busy ? 'One moment' : 'Yes, stop it'}
          </button>
        </>
      ) : (
        <button type="button" className="press quiet small" onClick={() => ask(true)}>
          Stop
        </button>
      )}
    </span>
  );
}
/** Pay it now or take the money back. Either is asked once more, because the first moves money and the second ends the bill. */
function PayOrNot({
  of: { bill, to, later },
  again,
  answered,
}: {
  of: Missed;
  again: () => void;
  answered?: ((words: string) => void) | undefined;
}): JSX.Element {
  const plug = usePlug(),
    home = atHome(useLive(plug.payPlan ?? NOT_YET)),
    [sure, ask] = useState<'resume' | 'release' | null>(null),
    [done, tell] = useState(''),
    one = useOne();
  const go = (action: 'resume' | 'release'): void =>
    void one.run(action, async () => {
      const answer = await plug.editPayday?.({ ...bill, action });
      if (typeof answer === 'object' && 'retryAt' in answer)
        throw new Error(
          'Nothing sent. Try again at ' +
            dayDate(answer.retryAt) +
            ', ' +
            clockTime(answer.retryAt, undefined, { seconds: true }) +
            ' or put the money back.',
        );
      if (answer === 'day') throw new Error('That is more than today’s limit leaves. Try again tomorrow, or take the money back.');
      if (answer !== true) throw new Error('No sure answer came. Look at this bill again before you pay it another way.');
      const back = home ? 'Returning to your wallet' : 'Returning to Spending',
        words = action === 'release' ? back : later ? 'Sent after the one-day wait' : 'Being paid';
      tell(words);
      answered?.(words);
      again();
    });
  if (done)
    return (
      <small className="end" role="status">
        {done}
      </small>
    );
  return (
    <span className="y-row-acts">
      {one.bad ? <small role="alert">{one.bad}</small> : null}
      {sure ? (
        <>
          <small>{sure === 'resume' ? `Pay ${short(bill.amount)} for ${bill.name}?` : 'Cancel this payment?'}</small>
          <button type="button" className="press quiet small" disabled={!!one.busy} onClick={() => ask(null)}>
            No
          </button>
          <button type="button" className="press quiet small" disabled={!!one.busy || (sure === 'resume' && !to)} onClick={() => go(sure)}>
            {one.busy ? 'One moment' : 'Yes'}
          </button>
        </>
      ) : (
        <>
          <button type="button" className="press quiet small" onClick={() => ask('release')}>
            Take it back
          </button>
          <button type="button" className="press quiet small" disabled={!to} onClick={() => ask('resume')}>
            {to ? 'Pay now' : 'Reading the recipient'}
          </button>
        </>
      )}
    </span>
  );
}
const Lines = ({
  title,
  of,
  under,
  again,
  stops = again,
  answered,
  phone = false,
}: {
  /** What came of a yes or a no, for as long as they stay: the line itself is gone once the bank has it. */
  answered?: ((one: LeftLine, words: string) => void) | undefined;
  /** The same for one that can only be stopped, not paid. */ stops?: (() => void) | undefined;
  title: string;
  of: readonly LeftLine[];
  under?: string;
  again?: () => void;
  phone?: boolean;
}): JSX.Element | null => {
  const { leave } = useContext(HouseIs),
    open = useOpen();
  return of.length ? (
    <section>
      <h3>{title}</h3>
      {under ? <p className="y-say">{under}</p> : null}
      <div className="y-rows">
        {of.map((one) => (
          <Fragment key={one.id}>
            <Row
              face={one.face}
              name={one.name}
              more={one.more}
              {...(one.stop && stops
                ? { end: <StopOne how={one.stop} again={stops} /> }
                : one.missed && again
                  ? { end: <PayOrNot of={one.missed} again={again} answered={answered && ((words) => answered(one, words))} /> }
                  : leave && { press: () => (one.page ? open('', one.page) : leave(one.at)), end: <Mark of="go" /> })}
            />
            {one.off ? (
              <Order
                order={{ do: 'stop all', account: one.off }}
                look="Stop it on the network"
                hold="Hold to stop it"
                phone={phone}
                red
                quiet
              />
            ) : null}
          </Fragment>
        ))}
      </div>
    </section>
  ) : null;
};
const Waits = ({ of }: { of: Left & { again(): void } }): JSX.Element | null => (
  <Lines
    title="Scheduled"
    of={of.waits}
    again={of.again}
    {...(of.waits.some((x) => x.stop) && { under: 'Not yours, or no longer wanted? Stop it before you unfreeze.' })}
  />
);
const Unread = ({ of }: { of: readonly string[] }): JSX.Element | null =>
  of.length ? <p className="y-say y-unread">We couldn’t check {listed(of)}, so this list may be incomplete. We keep checking.</p> : null;

/** Before the press: only what it can't stop. They read it while they still wonder whether to press. `all`: it also stops protected money on the network. */
export function CantStop({ all }: { all: boolean }): JSX.Element | null {
  const { runs: every, unread } = useLeft('before'),
    runs = every.filter((one) => !(all && one.ends));
  return runs.length || unread.length ? (
    <div className="y-left-over" role="status">
      <Lines title="Still active after a freeze" of={runs} />
      <Unread of={unread} />
    </div>
  ) : null;
}
/** The answer to a freeze. It stands there as long as the account is frozen, and afterwards only for what they still have to decide. */
export function WhatIsLeft({
  frozen,
  phone = false,
  read,
}: {
  frozen: boolean;
  phone?: boolean;
  /** Says once that all of it was read, so that what stands under it can come. */ read?: () => void;
}): JSX.Element | null {
  const left = useLeft(frozen ? 'frozen' : 'after'),
    asks = left.decide.length,
    { loading } = left,
    [answers, keep] = useState<readonly LeftLine[]>([]),
    decided = answers.filter((x) => !left.decide.some((one) => one.id === x.id));
  useEffect(() => {
    if (!loading) read?.();
  }, [loading, read]);
  if (!frozen)
    return asks || decided.length ? (
      <div className="y-left-over" role="status">
        {left.bankAway ? (
          <p className="y-say">
            {left.home
              ? 'The bank is unavailable. You can still return money to your wallet.'
              : 'The bank is unavailable. You can still return money to Spending.'}
          </p>
        ) : null}
        <Lines
          title={asks === 1 ? 'Your decision' : 'Your decisions'}
          of={left.decide}
          again={left.again}
          answered={({ id, face, name, at }, more) => keep((all) => [...all.filter((x) => x.id !== id), { id, face, name, at, more }])}
        />
        <Lines title="Decided" of={decided} />
      </div>
    ) : null;
  const words = listed(left.stopped);
  return (
    <div className="y-left-over" role="status">
      <section>
        <h3>Stopped</h3>
        <p className="y-say">
          {words[0]!.toUpperCase()}
          {words.slice(1)}. None can be started, not even by you.
        </p>
      </section>
      <Lines title="Still active" of={left.runs} />
      <Lines title={asks === 1 ? 'Your decision' : 'Your decisions'} of={left.decide} stops={left.again} phone={phone} />
      <Waits of={left} />
      <Unread of={left.unread} />
      {left.bankAway ? (
        <p className="y-say">The bank is unavailable. Bank payments show their last known status.</p>
      ) : left.loading ? (
        <p className="y-say">Checking for other pending items.</p>
      ) : !left.runs.length && !asks && !left.unread.length ? (
        <p className="y-say">Nothing else pending.</p>
      ) : null}
    </div>
  );
}
/** On the phone the press that opens the account stands on a page of its own. Whoever got in may have left a payment behind, so what waits stands over it. */
export function BeforeOpening(): JSX.Element | null {
  const left = useLeft('frozen');
  return left.waits.length || left.decide.length || left.unread.length ? (
    <div className="y-left-over">
      <Lines title={left.decide.length === 1 ? 'Your decision' : 'Your decisions'} of={left.decide} stops={left.again} />
      <Waits of={left} />
      <Unread of={left.unread} />
    </div>
  ) : null;
}
