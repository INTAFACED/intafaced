/** The one switch between the calm order page and Pro. It stands at the same place on both, under the thumb, and is remembered. */
import type { JSX } from 'react';
import { usePlug } from '../columns/kit.tsx';
import { usePro } from './pro-way.ts';
import { tick } from './touch.ts';

export function ProSwitch(): JSX.Element | null {
  const plug = usePlug(),
    pro = usePro(plug);
  if (plug.replayAt !== undefined) return null;
  return (
    <button
      type="button"
      role="switch"
      className="p-switch"
      aria-checked={pro.on}
      aria-label="Pro: the order book beside the order"
      onClick={() => {
        tick(6);
        pro.set({ on: !pro.on });
      }}
    >
      Pro
      <i aria-hidden />
    </button>
  );
}
