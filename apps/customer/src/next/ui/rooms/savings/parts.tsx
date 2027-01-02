/** What the Savings room is made of, the same on a laptop and on the phone: what there is, the switch, what moved, and a bad day to try out. */
import { useState, useSyncExternalStore, type FormEvent, type JSX } from 'react';
import { savesFromOurs } from '../../../base/brought.ts';
import { noBetter } from '../../../base/cents.ts';
import { dollarsIn } from '../../../base/command/numbers.ts';
import { cmp } from '../../../base/dec.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Dec, Refused } from '../../../plug.ts';
import type { SavingsNow, SavingsPart, TryOut } from '../../../plug/rooms/savings.ts';
import { when } from '../../columns/kit.tsx';
import { cash } from '../../columns/figure.ts';
import { useAmount } from '../../columns/which-number.tsx';
import { brief, canUse, Sum, useOne } from '../family.tsx';
import {
  dollarSays,
  earned,
  elsewhereSays,
  firstMove,
  heldSays,
  inIt,
  lossSays,
  moveNow,
  moveSays,
  nextSays,
  paidBy,
  rateSays,
  stateSays,
  reach,
} from './words.ts';
import './savings.css';

const never = (): (() => void) => () => undefined;
export function useSavings(engine: SavingsPart) {
  const user = useSyncExternalStore(engine.owner.watch, engine.owner.read, engine.owner.read),
    wallet = useSyncExternalStore(engine.wallet.watch, engine.wallet.read, engine.wallet.read),
    brought = useSyncExternalStore(engine.brought?.watch ?? never, () => engine.brought?.read() ?? null),
    answer = useLive(engine.now),
    one = useOne();
  return {
    user,
    wallet,
    /** A wallet they brought is open, which signs nothing for savings: its name. */
    brought,
    now: 'value' in answer ? answer.value : null,
    /** Since when nothing new has come. */
    old: answer.is === 'old' ? answer.at : null,
    unread: answer.is === 'unknown' ? answer.why : null,
    ...one,
    /** A press that says why when it didn't go. */
    press: (name: string, work: () => Promise<Refused | null>): Promise<boolean> =>
      one.run(name, async () => {
        const no = await work();
        if (no) throw new Error(no.words);
      }),
  };
}
export type Savings = ReturnType<typeof useSavings>;

/** Nobody's yet: what it does, and who pays for it. */
export function Tells({ children }: { children?: JSX.Element }): JSX.Element {
  return (
    <div className="sv-tells">
      <h2>Earn interest on spare dollars</h2>
      <p>Choose how much to keep in your wallet. The rest earns interest. Payments can draw from available savings.</p>
      <p className="rk-note">
        Borrowers pay a variable rate. You can lose money if a borrower defaults. Everyone in the pool shares the loss.
      </p>
      {children}
    </div>
  );
}
export function There({ is, now, old }: { is: Savings; now: SavingsNow; old: number | null }): JSX.Element {
  const { savings: s, plan } = now,
    says = reach(now),
    loss = lossSays(now),
    next = nextSays(now),
    held = heldSays(now) ?? (plan ? dollarSays(now) : null),
    elsewhere = elsewhereSays(now);
  return (
    <div className="sv-there">
      <h2>Savings balance</h2>
      <Sum>{s ? inIt(s.worth) : '–'}</Sum>
      <p className={says.warn ? 'rk-warn' : 'rk-note'}>{says.line}</p>
      {elsewhere ? <p className="rk-note">{elsewhere}</p> : null}
      <dl>
        <div>
          <dt>Interest earned</dt>
          <dd>{s?.earned ? earned(s.earned) : '–'}</dd>
        </div>
        {elsewhere ? null : (
          <div>
            <dt>Available in wallet</dt>
            <dd>{canUse(now.free)}</dd>
          </div>
        )}
        {plan ? (
          <div>
            <dt>Kept in wallet</dt>
            <dd>{brief(plan.keep)}</dd>
          </div>
        ) : null}
      </dl>
      {s && s.earned === null ? <p className="rk-note">This balance was moved by hand. Interest earned is unknown.</p> : null}
      {loss ? <p className="rk-warn">{loss}</p> : null}
      {now.walletOff ? (
        <p className="rk-warn">Wallet payments are off. No deposits. Your savings are still withdrawn when you need them.</p>
      ) : null}
      {held ? <p className="rk-warn">{held}</p> : null}
      {next ? <p className="rk-note">{next}</p> : null}
      {old === null ? null : <p className="rk-warn">Last updated {when(old)}. We’ll keep checking.</p>}
      <p className="rk-note">
        {rateSays(now)} {paidBy(now)}
      </p>
      {is.bad ? (
        <p className="rk-warn" role="alert">
          {is.bad}
        </p>
      ) : null}
    </div>
  );
}
/** Whether the level and its button stand there. Switched off they don't, unless what is inside can only come back after a new yes. */
const isAsking = ({ state, savings }: SavingsNow): boolean => state !== 'stopping' || savings?.why === 'must_sign';
/** They never had any: nothing moved, and none lie at another wallet of theirs. */
export const isNew = ({ state, moves, elsewhere, canSignStop }: SavingsNow): boolean =>
  state === 'off' && !moves.length && !elsewhere && !canSignStop;
const Off = ({ is, engine }: { is: Savings; engine: SavingsPart }): JSX.Element => (
  <button type="button" className="press quiet" disabled={is.busy !== null} onClick={() => void is.press('off', () => engine.off())}>
    {is.busy === 'off' ? 'Turning off…' : 'Turn off and withdraw all'}
  </button>
);
/** What they can do about it. At the wallet they had before, the one thing left is to switch it off. */
export function Acts(at: { is: Savings; engine: SavingsPart; now: SavingsNow }): JSX.Element | null {
  const { plan, elsewhere, state } = at.now;
  return (
    <>
      <Ends {...at} />
      {!elsewhere ? (
        isAsking(at.now) ? (
          <Level key={plan?.keep ?? 'off'} {...at} />
        ) : null
      ) : state === 'off' || state === 'stopping' ? null : (
        <div className="sv-level">
          <div className="sv-do">
            <Off {...at} />
          </div>
        </div>
      )}
    </>
  );
}
/** As long as somebody takes for the second press of a double one. */
const AGAIN_MS = 600;
/** A button of its own: as the same one it would become the next one during this very press, and confirm that. */
const OpenOurs = ({ is, engine }: { is: Savings; engine: SavingsPart }): JSX.Element => (
  <button
    type="button"
    className="press"
    disabled={is.busy !== null}
    onClick={() =>
      void is.press('open', async () => {
        await engine.openOurs?.();
        // The second press of a double one would fall on the button that takes its place.
        await new Promise((resolve) => setTimeout(resolve, AGAIN_MS));
        return null;
      })
    }
  >
    Open your INTAFACED wallet
  </button>
);
/** They switched it off and the signature that ends their approval is missing: another wallet was open then, or they declined it. */
function Ends({ is, engine, now }: { is: Savings; engine: SavingsPart; now: SavingsNow }): JSX.Element | null {
  // While it is switched off their wallet may be asked for it already.
  if (!now.canSignStop || is.busy === 'off') return null;
  // Those at the wallet they had before are ended by that one, whichever is open.
  const other = now.elsewhere ? null : is.brought;
  return (
    <div className="sv-level" role="note">
      <p className="rk-note">Your approval for deposits is still valid. One signature ends it. No money moves.</p>
      {/* The form below says the same of the wallet, and has the way to it. */}
      {other && !isAsking(now) ? <p className="rk-note">{savesFromOurs(other)}</p> : null}
      {other && isAsking(now) ? null : (
        <div className="sv-do">
          {other ? (
            <OpenOurs key="open" is={is} engine={engine} />
          ) : (
            <button
              key="end"
              type="button"
              className="press quiet"
              disabled={is.busy !== null}
              onClick={() => void is.press('end', engine.end)}
            >
              {is.busy === 'end' ? 'Ending approval…' : 'End approval'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
/** One sum and one press. The same form changes the level later. */
export function Level({ is, engine, now }: { is: Savings; engine: SavingsPart; now: SavingsNow }): JSX.Element {
  const on = now.state === 'on' || now.state === 'starting',
    first = now.plan?.keep ?? now.offers.keep ?? '',
    [typed, type] = useState<string | null>(null),
    { field, which, asks } = useAmount(typed ?? first, type),
    read = dollarsIn(typed ?? first),
    keep = read ?? '0',
    fits = read !== null,
    changed = !on || (fits && now.plan !== null && cmp(keep, now.plan.keep) !== 0),
    busy = is.busy !== null,
    go = (e: FormEvent): void => {
      e.preventDefault();
      if (!fits || !changed || busy || is.brought) return;
      void is.press('on', () => engine.on({ keep, most: now.offers.most })).then((done) => done && type(null));
    };
  return (
    <form className="sv-level" onSubmit={go}>
      <label>
        <span>Keep in wallet</span>
        <span className="rk-field">
          <span>$</span>
          <input {...field} />
        </span>
      </label>
      {which}
      <p className="rk-note">
        {!fits
          ? asks
            ? null
            : 'Enter an amount in dollars, for example 200.'
          : on && !changed
            ? 'You can change this anytime.'
            : (firstMove(now, keep) ?? 'Wallet balance can’t be read right now.')}
      </p>
      {on ? null : <p className="rk-note">Maximum in savings: {brief(now.offers.most)}. We pay the network fees.</p>}
      {is.brought ? <p className="rk-note">{savesFromOurs(is.brought)}</p> : null}
      <div className="sv-do">
        {is.brought ? (
          <OpenOurs key="open" is={is} engine={engine} />
        ) : changed ? (
          <button key="on" type="submit" className="press" disabled={!fits || busy || now.asOf === null || now.held !== null}>
            {is.busy === 'on'
              ? 'Saving…'
              : now.state === 'must_sign' || now.state === 'stopping'
                ? 'Turn on again'
                : on
                  ? 'Save'
                  : 'Turn on savings'}
          </button>
        ) : null}
        {on || now.state === 'must_sign' ? <Off is={is} engine={engine} /> : null}
      </div>
    </form>
  );
}
export const State = ({ now }: { now: SavingsNow }): JSX.Element | null => {
  const says = stateSays(now);
  return says ? (
    <p className="sv-state" role="status">
      {says}
    </p>
  ) : null;
};

/** To the cent below, as the wallet says it: rounded up it would name a cent that nobody got. */
const came = (amount: Dec): string => cash(noBetter(amount));
export function Moves({ now }: { now: SavingsNow }): JSX.Element {
  if (!now.moves.length) return <p className="rk-note sv-none">No deposits or withdrawals yet.</p>;
  return (
    <ol className="sv-moves">
      {now.moves.map((one) => (
        <li key={one.id} className={one.state === 'not_done' ? 'no' : undefined}>
          <span>
            {moveSays(one)}
            <small>{moveNow(one)}</small>
          </span>
          {one.transaction?.url ? (
            <a href={one.transaction.url} target="_blank" rel="noreferrer">
              {came(one.amount)}
            </a>
          ) : (
            <b>{came(one.amount)}</b>
          )}
        </li>
      ))}
    </ol>
  );
}
/** Only where the borrower is a program of ours. */
export function BadDay({ is, engine, now }: { is: Savings; engine: SavingsPart; now: SavingsNow }): JSX.Element | null {
  if (now.practiceDay === null) return null;
  const all: readonly (readonly [TryOut, string, string])[] = [
    ['month', 'One month later', 'Adds a month of interest.'],
    now.practiceDay === 'dry'
      ? ['calm', 'Borrowers repay', 'The pool has cash again.']
      : ['dry', 'Everything lent out', 'No cash in the pool. Nothing can be withdrawn.'],
    ['loss', 'Borrower defaults', '5% of the money lent is lost for good.'],
  ];
  return (
    <div className="sv-try">
      {all.map(([what, name, does]) => (
        <button key={what} type="button" disabled={is.busy !== null} onClick={() => void is.press(what, () => engine.attempt(what))}>
          <b>{name}</b>
          <small>{is.busy === what ? 'Running…' : does}</small>
        </button>
      ))}
    </div>
  );
}
