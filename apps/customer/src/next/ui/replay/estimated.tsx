/** What of the ten minutes is worked out and not recorded, in the same words wherever they run. */
import type { ReactNode } from 'react';
import { plainNames } from './format';

export function Estimated({
  gaps,
  shut,
  children,
}: {
  readonly gaps: readonly string[];
  readonly shut: () => void;
  readonly children?: ReactNode;
}) {
  return (
    <div
      className="rp-modal-back"
      role="dialog"
      aria-modal="true"
      aria-label="What is estimated"
      onClick={(e) => {
        if (e.target === e.currentTarget) shut();
      }}
    >
      <div className="rp-modal float">
        <div className="rp-modal-head">
          <h2>What is estimated</h2>
          <button type="button" className="x" onClick={shut} aria-label="Close">
            ×
          </button>
        </div>
        <div className="rp-modal-body">
          <p className="rp-modal-note">
            Both versions start from the same positions at the opening mark and run through the same one-minute prices. Neither version
            touches any live account or copies later trades.
          </p>
          <p className="rp-modal-note">
            Simulated fills assume unlimited depth at the modeled bid or ask; actual slippage is unknown. Stops fill at the trigger within a
            modeled minute or at the opening quote after a gap.
          </p>
          {gaps.length > 0 ? (
            <ul className="rp-modal-list">
              {gaps.map((g, i) => (
                <li key={i}>{plainNames(g)}</li>
              ))}
            </ul>
          ) : null}
          {children}
        </div>
      </div>
    </div>
  );
}
