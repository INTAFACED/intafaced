/** The field for "your real trades", the same on the desk and on the phone: which address stands in it, and when it is read by itself. */
import { useEffect, useState } from 'react';
import type { CopyNow } from '../plug/copy.ts';
import type { RealNow, RealTrades } from '../plug/real-trades.ts';
import type { Live, Plug } from '../plug.ts';
import { NOT_YET } from './known.ts';
import { useLive } from './use-live.ts';

const NONE: RealNow = { at: 'none' };
const WHOLE = /^0x[0-9a-f]{40}$/i;
/** Said wherever it can be pasted: what is asked for, and what happens to it. */
export const REAL_ASKS =
  'See what made you money and what lost it. The public address is enough: no key, no signature, and nothing can be traded from here. Our server reads what is public there and keeps it with the address for a quarter of an hour, for you alone. This browser remembers the address until you press “Forget it” or sign out.';
export const shortOf = (address: string): string => `${address.slice(0, 6)}…${address.slice(-4)}`;

export interface RealAsked {
  readonly now: RealNow;
  readonly address: string;
  type(next: string): void;
  /** True: a whole address was pasted and is being read, so the field needn't take it too. */
  pasted(text: string): boolean;
  read(address?: string): void;
  /** Null: nothing is remembered. */
  readonly forget: (() => void) | null;
}
/** `itself`: somebody opened it to see them, so the address that is known is read without another press. */
export function useReal(plug: Plug, real: RealTrades, itself: boolean): RealAsked {
  const known = useLive(real.last),
    now = useLive(real.now),
    copy = useLive<CopyNow>((plug.copy?.now ?? NOT_YET) as Live<CopyNow>),
    [typed, type] = useState<string | null>(null),
    last = 'value' in known ? known.value : '',
    // Whoever brought their account here has said already which one it is.
    copied =
      'value' in copy
        ? ((copy.value.at === 'copied' ? copy.value.made : copy.value.at === 'read' ? copy.value.found : null)?.address ?? '')
        : '',
    first = last || copied,
    shown = 'value' in now ? now.value : NONE;
  useEffect(() => {
    if (itself && first && shown.at === 'none' && typed === null) real.read(first);
  }, [itself, first, shown.at, typed, real]);
  return {
    now: shown,
    address: typed ?? first,
    type,
    pasted(text) {
      const whole = text.trim();
      if (!WHOLE.test(whole)) return false;
      type(whole);
      real.read(whole);
      return true;
    },
    read(address = typed ?? first) {
      if (!address.trim()) return;
      type(address);
      real.read(address);
    },
    forget: last
      ? () => {
          type('');
          real.forget();
        }
      : null,
  };
}
