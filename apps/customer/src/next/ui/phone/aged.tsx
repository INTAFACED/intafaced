/** Beside a price on the phone: that it is of before, in the words the room's top line uses (#20642). A sheet covers that line. */
import type { JSX, ReactNode } from 'react';
import { useAge } from '../../base/prices.ts';
import type { MarketId } from '../../plug.ts';
import { usePlug } from '../columns/kit.tsx';

/** `or`: what stands in its place while the price is of now. */
export function Aged({ id, or = null, told }: { id: MarketId; or?: ReactNode; /** Said aloud too. */ told?: boolean }): JSX.Element {
  const age = useAge(usePlug().quote(id));
  if (!age) return <>{or}</>;
  return (
    <small className={`c-aged${age.quiet ? '' : ' warn'}`} role={told ? 'status' : undefined}>
      {age.say}
    </small>
  );
}
