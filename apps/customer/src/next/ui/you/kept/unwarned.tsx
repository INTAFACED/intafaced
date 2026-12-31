/** Whether they hear about an account: that nobody would tell them of a claim on it, and the way off their list for one that isn't theirs. */
import { useState, type JSX } from 'react';
import { UNWARNED } from '../../../base/protected-said.ts';
import type { Refused } from '../../../plug.ts';
import type { Account } from '../../../plug/protected.ts';
import { usePlug } from '../../columns/kit.tsx';
import { Press } from '../bits.tsx';
import { Heard } from './order.tsx';

export function Unwarned({ account }: { account: Account }): JSX.Element | null {
  const part = usePlug().protected,
    [busy, setBusy] = useState(false),
    [said, say] = useState<Refused | null>(null);
  if (!part || !account.unwarned) return null;
  const on = async (): Promise<void> => {
    setBusy(true);
    say(null);
    const out = await part.warn(account.address);
    setBusy(false);
    if (out !== true) say(out);
  };
  return (
    <>
      <p className="y-wrong" role="status">
        {UNWARNED}
      </p>
      {said ? <Heard of={said} /> : null}
      <Press quiet small off={busy} press={() => void on()}>
        {busy ? 'One moment…' : 'Switch them on'}
      </Press>
    </>
  );
}

/**
 * Wherever no key and no wallet here owns it: somebody else may have put it there. Being named as its next owner shows nothing, because whoever owns an
 * account, and their friends, can name any address.
 */
export function NotMine({ account }: { account: Account }): JSX.Element | null {
  if (account.key !== null && account.key !== 'other' && account.key !== 'next') return null;
  return (
    <TakeOff
      address={account.address}
      asks="Isn’t this account yours?"
      then="You get no more warnings about it, and what you send there counts toward your limit. If it is yours, its main key brings it back."
    />
  );
}
/** The way off their list, for every account on it that they don't own. It asks once more, because whoever they help counts on it. */
export function TakeOff({ address, asks, then }: { address: string; asks: string; then: string }): JSX.Element | null {
  const part = usePlug().protected,
    [sure, ask] = useState(false),
    [busy, setBusy] = useState(false),
    [said, say] = useState<Refused | null>(null);
  if (!part) return null;
  const off = async (): Promise<void> => {
    setBusy(true);
    say(null);
    const out = await part.drop(address);
    setBusy(false);
    if (out !== true) say(out);
  };
  return (
    <>
      <p className="y-say">{sure ? then : asks}</p>
      {said ? <Heard of={said} /> : null}
      <Press quiet small off={busy} press={() => (sure ? void off() : ask(true))}>
        {busy ? 'One moment…' : sure ? 'Yes, take it off my list' : 'Take it off my list'}
      </Press>
    </>
  );
}
