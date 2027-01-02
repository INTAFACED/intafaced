/** What can leave them, the same on both sizes: the day's limit, everything that can still go, and one press that stops new payments. */
import { useState, type JSX, type ReactNode } from 'react';
import { cmp, isDec, sign, toPixel } from '../../../base/dec.ts';
import { theRest } from '../../../base/from-when.ts';
import { useFreeze } from '../../../base/frozen.ts';
import { FROZEN, NO_RAISE } from '../../../base/stopped.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Dec, Refused, Time } from '../../../plug.ts';
import type { LimitsPart, Paid, Ward } from '../../../plug/rooms/limits.ts';
import { day, hour, useKnown, usePlug } from '../../columns/kit.tsx';
import { useKeepsSpending } from '../../columns/pieces.tsx';
import { cash } from '../../columns/figure.ts';
import { brief, canUse, Chips, Letter, Sum, useOne } from '../family.tsx';

const DAY = 86_400_000;
const sameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString();
/** "14:05", "tomorrow at 14:05", "3 Jan at 14:05". */
export const said = (at: Time, now: Time): string =>
  sameDay(at, now) ? hour(at) : `${sameDay(at, now + DAY) ? 'tomorrow' : day(at)} at ${hour(at)}`;

/** What a service answers with a sentence is shown as one. */
const orSay = async (asked: Promise<true | Refused>): Promise<void> => {
  const one = await asked;
  if (one !== true) throw new Error(one.words);
};
const NAMES: Record<Paid['kind'], string> = {
  person: 'A payment',
  link: 'A link',
  purchase: 'A purchase',
  membership: 'A membership',
  refund: 'Money you give back',
  saving: 'Into your savings',
  payout: 'A payout',
  signed: 'Signed by your wallet',
  sent: 'Sent from your wallet',
};
export const nameOf = (one: Paid): string => one.title || NAMES[one.kind];

export interface LimitsNow {
  readonly engine: LimitsPart;
  /** A heading, as this size writes it. */
  readonly head: (words: string) => ReactNode;
}
const Reading = ({ why }: { why: string | null }): JSX.Element => (
  <p className="rk-note" role="status">
    {why ?? 'Reading'}
  </p>
);

/** One of a few, or another one that they type. Null: none of their own. */
const FEW: readonly Dec[] = ['100', '250', '500'],
  MORE: readonly Dec[] = ['2500'];
/** Null is none at all. */
const same = (a: Dec | null, b: Dec | null): boolean => (a === null || b === null ? a === b : cmp(a, b) === 0);
export function Daily({ engine, head }: LimitsNow): JSX.Element {
  const now = useLive(engine.ward),
    keeps = useKeepsSpending(),
    frozen = useFreeze(usePlug());
  return (
    <>
      {head('In one day')}
      {'value' in now ? (
        <>
          {frozen === null ? <Reading why={null} /> : <Used ward={now.value} frozen={frozen} />}
          {now.is === 'old' ? <p className="rk-warn">This can’t be read right now. It is what we last knew.</p> : null}
          <Another key={`${now.value.day} ${now.value.next?.day}`} ward={now.value} engine={engine} frozen={frozen} />
        </>
      ) : (
        <Reading why={now.is === 'unknown' ? now.why : null} />
      )}
      <p className="rk-note">
        It counts the dollars you pay by card, by bank, to people, to sellers and by link, and what you send to an address with the wallet
        we made for you, also from trading. Not counted yet: other coins, and what a wallet you brought yourself sends to an address.
      </p>
      <p className="rk-note">
        {!keeps
          ? 'What stays yours isn’t counted: money for trading, and for your protected money 24 hours after we told you it counts as yours. What protected money pays out has the limit you gave it there.'
          : 'What stays yours isn’t counted: money for trading, for Spending, and for your protected money 24 hours after we told you it counts as yours. What protected money pays out has the limit you gave it there.'}
      </p>
    </>
  );
}
function Used({ ward, frozen }: { ward: Ward; frozen: boolean }): JSX.Element {
  const { left } = ward,
    [first] = ward.frees,
    now = Date.now();
  if (left === null || ward.day === null)
    return (
      <div className="lm-now">
        <Sum>{frozen ? canUse('0') : 'No limit'}</Sum>
        {frozen ? <p className="lm-of">{FROZEN}</p> : null}
        <p className="rk-note">
          {sign(ward.wentOut) > 0
            ? `${cash(ward.wentOut)} ${frozen ? 'is used or promised' : 'went or can still go'} within 24 hours.`
            : 'Set one below.'}
        </p>
      </div>
    );
  const part = Math.min(1, toPixel(ward.wentOut) / toPixel(ward.day));
  return (
    <div className="lm-now">
      <Sum>{canUse(frozen ? '0' : left)}</Sum>
      <p className="lm-of">{frozen ? FROZEN : ward.offSince === null ? 'can still go now' : 'could go, but you stopped new payments'}</p>
      <div className="lm-bar" aria-hidden>
        <i style={{ scale: `${part} 1` }} />
      </div>
      <p className="rk-note">
        {sign(ward.wentOut) > 0
          ? `${cash(ward.wentOut)} of your ${brief(ward.day)} a day is used or promised.`
          : `Up to ${brief(ward.day)} in any 24 hours. Nothing has gone yet.`}
        {first && !frozen
          ? ` ${cmp(first.amount, ward.wentOut) === 0 ? 'It is free again' : `${cash(first.amount)} more can go`} ${sameDay(first.from, now) ? 'at ' : ''}${said(first.from, now)}.${theRest(ward.frees, null, cash, now, left)}`
          : ''}
      </p>
    </div>
  );
}
function Another({ ward, engine, frozen }: { ward: Ward; engine: LimitsPart; frozen: boolean | null }): JSX.Element {
  const { day: holds, start, most, next } = ward,
    /** Above what everybody has, up to the most: each counts only a day after they ask. */
    above =
      start === null || most === null || cmp(start, most) >= 0 ? [] : [...MORE.filter((x) => cmp(x, start) > 0 && cmp(x, most) < 0), most],
    few = FEW.filter((one) => start === null || cmp(one, start) < 0),
    own = same(holds, start) ? null : holds,
    [pick, set] = useState<string>(own === null ? 'none' : ([...few, ...above].find((x) => same(x, own)) ?? 'other')),
    [typed, type] = useState(pick === 'other' ? own! : ''),
    one = useOne(),
    now = Date.now(),
    asked = pick === 'none' ? null : pick === 'other' ? typed.trim() : pick,
    good = asked === null || (/^\d{1,9}(\.\d{1,2})?$/.test(asked) && isDec(asked) && sign(asked) > 0),
    tooMuch = good && asked !== null && most !== null && cmp(asked, most) > 0,
    /** What it comes to: nothing of their own is what everybody has. */
    will = asked ?? start,
    higher = good && holds !== null && (will === null || cmp(will, holds) > 0),
    stays = good && same(will, holds),
    waits = !!next && good && same(will, next.day),
    /** The one that was asked for says so on itself, so that nobody presses it twice. */
    soon = (of: Dec | null, words: string): string =>
      next && same(next.day, of)
        ? `${words}, from ${sameDay(next.from, now) ? hour(next.from) : sameDay(next.from, now + DAY) ? 'tomorrow' : day(next.from)}`
        : words,
    name = (x: Dec): string => (most !== null && same(x, most) ? `${brief(x)}, the most` : brief(x));
  return (
    <div className="lm-set">
      {next ? (
        <div className="lm-next">
          <p>
            {next.day === null ? 'No limit' : `${brief(next.day)} a day`} from {said(next.from, now)}.
          </p>
          <button
            type="button"
            className="m-copy"
            disabled={!!one.busy || holds === null}
            onClick={() => void one.run('keep', () => orSay(engine.day(holds)))}
          >
            Keep {holds === null ? 'none' : brief(holds)}
          </button>
        </div>
      ) : null}
      <Chips
        label="The most in 24 hours"
        of={[
          ...few.map((x) => [x, soon(x, brief(x))] as const),
          ['none', soon(start, start === null ? 'No limit' : name(start))],
          ...above.map((x) => [x, soon(x, name(x))] as const),
          ['other', 'Another'],
        ]}
        on={pick}
        set={(x) => {
          one.hush();
          set(x);
        }}
      />
      {pick === 'other' ? (
        <label className="rk-field">
          <span>$</span>
          <input
            inputMode="decimal"
            autoComplete="off"
            aria-label="Another limit in dollars"
            value={typed}
            onChange={(e) => type(e.target.value)}
          />
        </label>
      ) : null}
      {tooMuch ? <p className="rk-note">{`${brief(most!)} a day is the most for everybody.`}</p> : null}
      {stays || waits || !good || tooMuch ? null : higher && frozen ? (
        <p className="rk-note">{NO_RAISE}</p>
      ) : (
        <>
          <button
            type="button"
            className="press"
            // A raise waits until somebody has said whether the account is frozen.
            disabled={!!one.busy || (higher && frozen === null)}
            onClick={() => void one.run('set', () => orSay(engine.day(asked)))}
          >
            {one.busy === 'set'
              ? 'One moment'
              : will === null
                ? 'No limit any more'
                : asked === null
                  ? `Back to ${brief(will)} a day`
                  : higher
                    ? `Raise to ${brief(will)} a day`
                    : `${brief(will)} a day`}
          </button>
          <p className="rk-note">
            {higher
              ? `If you ask now, it counts from ${said(now + DAY, now)}. We tell you at once on every device and address you switched on, and one press stops it. If a device or an address of yours was removed shortly before or after, it counts a day later.`
              : 'Less holds at once.'}
          </p>
        </>
      )}
      {one.bad ? (
        <p className="rk-warn" role="alert">
          {one.bad}
        </p>
      ) : null}
    </div>
  );
}

const WHERE = (one: Paid, now: Time, frozen: boolean): string =>
  one.kind === 'sent'
    ? 'Not seen on the network yet'
    : one.state === 'later' && one.from !== null
      ? isPaused(one, frozen)
        ? `Set for ${said(one.from, now)}`
        : `Can’t go before ${said(one.from, now)}`
      : one.until !== undefined
        ? `Can go until ${said(one.until, now)}`
        : frozen
          ? 'May have left before you froze your account'
          : 'On its way';
/** Nobody but the wallet knows what it is for, so its name is what the wallet did. */
const isBare = ({ kind }: Paid): boolean => kind === 'signed' || kind === 'sent';
/** We hold what was signed for it, and hand it in for nobody who froze their account. What the wallet signed for others can go all the same. */
const isPaused = (one: Paid, frozen: boolean): boolean => frozen && one.state === 'later' && !isBare(one);
/** The name of a payment is who gets it, unless it has one of its own. */
const besideOf = (one: Paid): boolean => one.payee !== null && (one.title !== '' || isBare(one));
function Lines({ of, frozen }: { of: readonly Paid[]; frozen: boolean }): JSX.Element {
  const at = Date.now();
  return (
    <ul className="lm-open">
      {of.map((one) => {
        const where = WHERE(one, at, frozen);
        return (
          <li key={one.id}>
            <Letter of={isBare(one) ? nameOf(one) : (one.payee ?? nameOf(one))} />
            <span>
              <b>{nameOf(one)}</b>
              <small>{besideOf(one) ? `${one.payee}, ${where.slice(0, 1).toLowerCase()}${where.slice(1)}` : where}</small>
            </span>
            <em>{cash(one.amount)}</em>
          </li>
        );
      })}
    </ul>
  );
}
export function Open({ engine, head }: LimitsNow): JSX.Element {
  const now = useLive(engine.open),
    frozen = useFreeze(usePlug());
  if (!('value' in now) || frozen === null)
    return (
      <>
        {head('Can still go')}
        <Reading why={now.is === 'unknown' ? now.why : null} />
      </>
    );
  const paused = now.value.filter((one) => isPaused(one, frozen)),
    goes = now.value.filter((one) => !isPaused(one, frozen));
  return (
    <>
      {goes.length || !paused.length ? head('Can still go') : null}
      {goes.length ? (
        <Lines of={goes} frozen={frozen} />
      ) : paused.length ? null : (
        <p className="rk-note">No payment to a person, to a seller, into a link or into your savings is on its way or signed for later.</p>
      )}
      {paused.length ? (
        <>
          {head('Paused')}
          <p className="rk-note">Your account is frozen, so none of these goes out. Payments due meanwhile aren’t made up later.</p>
          <Lines of={paused} frozen={frozen} />
        </>
      ) : null}
    </>
  );
}
export function Off({ engine, head }: LimitsNow): JSX.Element | null {
  const ward = useLive(engine.ward),
    frozen = useFreeze(usePlug()),
    keeps = useKeepsSpending(),
    one = useOne();
  if (!('value' in ward)) return null;
  const { offSince } = ward.value;
  return (
    <>
      {head(offSince === null ? 'Stop new payments' : 'New payments are stopped')}
      <p className="rk-note">
        {frozen
          ? `${FROZEN} ${offSince === null ? 'Stop payments too, and' : `Since ${said(offSince, Date.now())} payments from your wallet are stopped too, and`} they stay off once it is open again, until you turn them back on.`
          : offSince === null
            ? 'Nobody can send or swap money from your wallet in this app, not even you, until you turn it back on. What you signed before still goes.'
            : `Since ${said(offSince, Date.now())}. Nobody can send or swap money from your wallet in this app. What you signed before still goes.`}
      </p>
      {frozen === null ? null : (
        <p className="rk-note">
          {frozen
            ? 'Your card and new trades are stopped too. Open trades stay open, and you can still close them. A wallet you brought yourself can still send outside this app.'
            : !keeps
              ? 'Nor can they send any from trading or take the key of your wallet. Trading itself goes on: freezing your account stops it too. A wallet you brought yourself can still pay a seller.'
              : 'Nor can they send any from trading, move any into Spending or take the key of your wallet. Your card goes on with what is in Spending, and so does trading itself: freezing your account stops them too. A wallet you brought yourself can still pay a seller.'}
        </p>
      )}
      <button
        type="button"
        className={offSince === null ? 'press quiet' : 'press'}
        disabled={!!one.busy}
        onClick={() => void one.run('off', () => orSay(offSince === null ? engine.off() : engine.on()))}
      >
        {one.busy ? 'One moment' : offSince === null ? 'Stop now' : 'Let payments go again'}
      </button>
      {one.bad ? (
        <p className="rk-warn" role="alert">
          {one.bad}
        </p>
      ) : null}
    </>
  );
}
export const TELLS =
  'Say how much you pay in a day at most. See which payments to people, links and savings can still go, and stop new payments from your wallet with one press.';
