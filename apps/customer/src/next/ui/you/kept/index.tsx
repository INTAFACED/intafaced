/** The protected money's own pages in the account: on the Mac a picture beside what to do, on the phone one sheet. */
import { useState, type JSX } from 'react';
import { useKnown, usePlug } from '../../columns/kit.tsx';
import type { Act } from '../../columns/trail.ts';
import { Pane } from '../../glass/pool.tsx';
import { Mark } from '../bits.tsx';
import { linkOf } from './ends.ts';
import { first, OnPhone, Setting, Trying } from './protect.tsx';
import { DAYS, Rescue, Road, type Old } from './rescue.tsx';
import './kept.css';

const OLD: Readonly<Partial<Record<Act['do'], Old>>> = { 'key lost': 'lost', 'key taken': 'taken' };
export const isKept = (act: Act | undefined): boolean => act?.do === 'protect' || (!!act && act.do in OLD);

export function KeptRoom({ act, shut }: { act: Act; shut(): void }): JSX.Element {
  const part = usePlug().protected,
    offer = useKnown(part?.offer) ?? null,
    account = useKnown(part?.account) ?? null,
    mine = useKnown(part?.mine) ?? null,
    asked = useKnown(mine ? part?.asked(mine) : undefined) ?? null,
    [choice, set] = useState(first),
    old = OLD[act.do];
  return (
    <>
      <Pane className="k-room" edge={20} label={old ? DAYS[old].title : 'Protect your money'}>
        {!offer ? (
          <p className="y-say">The network can’t be read right now.</p>
        ) : !old ? (
          <Trying offer={offer} choice={choice} set={set} />
        ) : account ? (
          <Road old={old} account={account} offer={offer} asked={asked} hasKey={!!mine} />
        ) : null}
      </Pane>
      <Pane className="y-hand" edge={20} label={old ? DAYS[old].head : 'Your phone'}>
        <div className="y-act">
          <button type="button" className="y-back" onClick={shut}>
            <Mark of="go" />
            Your account
          </button>
          <h2>{old ? DAYS[old].head : 'Your main key belongs on your phone'}</h2>
          {old ? <Rescue old={old} /> : <OnPhone link={linkOf('protect', choice)} />}
        </div>
      </Pane>
    </>
  );
}
export function KeptSheet({ act }: { act: Act }): JSX.Element {
  const offer = useKnown(usePlug().protected?.offer) ?? null,
    old = OLD[act.do];
  if (old) return <Rescue old={old} phone />;
  return offer ? <Setting offer={offer} start={first()} /> : <p className="y-say">The network can’t be read right now.</p>;
}
/** The two ways out, in the list of what to do when something is wrong. */
export function KeptTrouble({ go }: { go(act: Act): void }): JSX.Element | null {
  const part = usePlug().protected,
    has = useKnown(part?.account);
  if (useKnown(part?.here) !== true || !has) return null;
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
