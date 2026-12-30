/** Nobody would hear of a claim on this account: said for as long as it is so, with the one press that ends it. */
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
