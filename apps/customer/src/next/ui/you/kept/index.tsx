/** The protected money's own pages in the account: on the Mac a picture beside what to do, on the phone one sheet. */
import { useState, type JSX, type ReactNode } from 'react';
import { protectedWords } from '../../../base/protected-said.ts';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import { useWhy } from '../../columns/state.tsx';
import type { Act } from '../../columns/trail.ts';
import { Pane } from '../../glass/pool.tsx';
import { Mark } from '../bits.tsx';
import { choiceOf, limitOf, linkOf } from './ends.ts';
import { Ends } from './ends.tsx';
import { Friend } from './friend.tsx';
import { HandOver } from './hand-over.tsx';
import { Helping } from './helping.tsx';
import { Kept, State } from './money.tsx';
import { DAILY, first, MANY, NotCovered, OnPhone, Setting, Trying } from './protect.tsx';
import { DAYS, movedOn, Rescue, Road, sum, type Old } from './rescue.tsx';
import { calledOf } from './said.ts';
import { alarmed, isEmpty, requestFor, usePicked } from './which.tsx';
import './kept.css';

const OLD: Readonly<Partial<Record<Act['do'], Old>>> = { 'key lost': 'lost', 'key taken': 'taken' };
export const isKept = (act: Act | undefined): boolean => act?.do === 'protect' || act?.do === 'kept money' || (!!act && act.do in OLD);

/** All of it stands only where it can be used. Elsewhere the true reason does, on the phone and on the Mac. */
export function IfOpen({ children }: { children: ReactNode }): JSX.Element {
  const part = usePlug().protected,
    here = useKnown(part?.here),
    shut = useKnown(part?.shut),
    why = useWhy(WHAT, part?.here);
  return here === true ? (
    <>{children}</>
  ) : (
    <p className="y-say" role="status">
      {why ?? shut ?? 'Protected money isn’t offered here.'}
    </p>
  );
}
const WHAT = 'Protected money';

export function KeptRoom({ act, shut, go }: { act: Act; shut(): void; go(act: Act): void }): JSX.Element {
  const part = usePlug().protected,
    offer = useKnown(part?.offer) ?? null,
    old = OLD[act.do],
    picked = usePicked(act, !!old),
    { account, all, unread, none } = picked,
    mine = requestFor(useKnown(part?.mine), account),
    asked = useKnown(mine ? part?.asked(mine) : undefined) ?? null,
    [choice, set] = useState(first),
    // Once it is there, setting it up is over, also when it was the phone that did it.
    has = !old && !none;
  return (
    <>
      <Pane className="k-room" edge={20} label={old ? DAYS[old].title : has ? 'If something happens' : 'Protect your money'}>
        {unread || !offer ? (
          <p className="y-say" role="status">
            {unread}
          </p>
        ) : has && !account ? (
          <div className="k-say">
            <h1>Choose the account you mean</h1>
            <p>The one you came for isn’t among yours right now.</p>
          </div>
        ) : has && account ? (
          <div className="k-try">
            <div className="k-say">
              {[...all].length > 1 ? <small>{calledOf(account)}</small> : null}
              <h1>{alarmed(account) ? 'Pending request. Was it you?' : protectedWords(account, sum)}</h1>
              <p>
                {alarmed(account)
                  ? 'What it is and when it takes effect stands beside this. Stop it there if it wasn’t you.'
                  : isEmpty(account)
                    ? 'Make a deposit first. This is how each bad day ends then, with the friends and the limit you have now.'
                    : 'This is how each bad day ends, with the friends and the limit you have now.'}
              </p>
            </div>
            <Ends
              of={{
                dollarsADay: limitOf(account, offer),
                friends: account.guardians.length,
                need: account.need,
                overrule: account.overrule,
                everyday: account.everyday !== null,
              }}
              waits={offer.waits}
            />
            <NotCovered waits={offer.waits} account={account} />
          </div>
        ) : !old ? (
          <Trying offer={offer} choice={choice} set={set} />
        ) : account && movedOn(account, mine) ? (
          <div className="k-say">
            <small>{DAYS[old].title}</small>
            <h1>This account has another main key now</h1>
            <p>What you asked your friends for is over. Beside this stands what you can do.</p>
          </div>
        ) : account ? (
          <Road old={old} account={account} offer={offer} asked={asked} hasKey={!!mine} />
        ) : (
          <div className="k-say">
            <small>{DAYS[old].title}</small>
            <h1>Say first which account it is</h1>
            <p>This device doesn’t know it yet. Its address is enough, and any of your friends can read it to you.</p>
          </div>
        )}
      </Pane>
      <Pane className="y-hand" edge={20} label={old ? DAYS[old].head : has ? 'Protected money' : 'Your phone'}>
        <div className="y-act">
          <button type="button" className="y-back" onClick={shut}>
            <Mark of="go" />
            Your account
          </button>
          <h2>{old ? DAYS[old].head : has ? 'Protected money' : 'Your main key belongs on your phone'}</h2>
          {old ? (
            <Rescue key={picked.account?.address} old={old} of={act.id} picked={picked} go={go} />
          ) : has ? (
            <Kept picked={picked} phone={false} go={go} />
          ) : (
            <OnPhone link={linkOf('protect', choice)} offer={offer} />
          )}
        </div>
      </Pane>
    </>
  );
}
export const KeptSheet = (props: { act: Act; go(act: Act): void }): JSX.Element => (
  <IfOpen>
    <Sheet {...props} />
  </IfOpen>
);
function Sheet({ act, go }: { act: Act; go(act: Act): void }): JSX.Element {
  const part = usePlug().protected,
    offer = useKnown(part?.offer) ?? null,
    old = OLD[act.do],
    picked = usePicked(act, !!old);
  if (act.do === 'help friend') return <Friend id={act.id} phone />;
  if (act.do === 'hand over') return <HandOver id={act.id} phone go={go} />;
  if (act.do === 'helped') return <Helping id={act.id} phone go={go} />;
  if (old) return <Rescue key={picked.account?.address} old={old} of={act.id} picked={picked} phone go={go} />;
  if (!offer || !picked.none) return <Kept picked={picked} phone go={go} />;
  const { dollarsADay, friends } = choiceOf(act.id, first(), DAILY, MANY);
  return (
    <Setting
      offer={offer}
      start={{ dollarsADay: dollarsADay ?? '500', friends, people: [] }}
      take={null}
      phone
      done={() => go({ do: 'kept money' })}
    />
  );
}
export { Friend, HandOver, Helping, State };
/** The two ways out, in the list of what to do when something is wrong. Also on a new device, which can't know that there is an account. */
export function KeptTrouble({ go }: { go(act: Act): void }): JSX.Element | null {
  if (useKnown(usePlug().protected?.here) !== true) return null;
  return (
    <div className="y-doors">
      {(['lost', 'taken'] as const).map((old) => (
        <button key={old} type="button" className="press quiet" onClick={() => go({ do: old === 'lost' ? 'key lost' : 'key taken' })}>
          <Mark of={old === 'lost' ? 'key' : 'alarm'} />
          <span>
            {DAYS[old].title}
            <small>{DAYS[old].head}</small>
          </span>
        </button>
      ))}
    </div>
  );
}
