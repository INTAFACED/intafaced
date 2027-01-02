/** One question, once: whether we may be named as the one who brought them to the exchange. A no is kept, and nobody asks again. */
import { useMemo, useState, type ComponentType, type JSX, type ReactNode } from 'react';
import { cash, pct } from '../columns/figure.ts';
import { mul, sub } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { useLive } from '../../base/use-live.ts';
import type { Plug } from '../../plug.ts';
import '../alerts/tell-here.css';
import './referral.css';

const REFERRAL = 'Lower exchange fees';
export function AskReferral({
  plug,
  on: Box,
}: {
  plug: Plug;
  on: ComponentType<{ label: string; className?: string; children: ReactNode }>;
}): JSX.Element | null {
  const kept = useMemo(() => plug.kept?.('referral-no', false), [plug]),
    said = useLive(kept ?? NOT_YET),
    asks = useLive(plug.money?.referral ?? NOT_YET),
    [is, set] = useState<'ask' | 'asking' | { no: string }>('ask'),
    refer = plug.money?.refer;
  if (plug.mode === 'watching' || !kept || !refer || said.is !== 'known' || said.value || !('value' in asks) || !asks.value) return null;
  const { takesOff, bringsUs } = asks.value;
  const yes = (): void => {
    set('asking');
    void refer().then(
      (no) => set(no ? { no: no.words } : 'ask'),
      () => set({ no: 'No response. Try again.' }),
    );
  };
  return (
    <Box className="m-referral" label={REFERRAL}>
      <div className="tellme">
        <div className="tellme-said">
          <p>
            <span>
              Set INTAFACED as your referrer: the exchange takes {pct(takesOff, 0, false)} off its fees for you, and pays us{' '}
              {pct(bringsUs, 0, false)} of the fees you pay there. This can be set only once and can’t be changed later.
            </span>
          </p>
          <p>
            <span>
              What changes: of every $100 in exchange fees you pay {cash(mul(sub('1', takesOff), '100', 'half-up'))}. Your trades, your
              money and our own fee stay the same.
            </span>
          </p>
          {typeof is === 'object' ? <p role="status">{is.no}</p> : null}
          <div className="tellme-do">
            <button type="button" className="tellme-go" disabled={is === 'asking'} onClick={yes}>
              {is === 'asking' ? 'Asking your wallet…' : 'Yes, use it'}
            </button>
            <button type="button" disabled={is === 'asking'} onClick={() => kept.set(true)}>
              No, don’t ask again
            </button>
          </div>
        </div>
      </div>
    </Box>
  );
}
