import type { Smaller } from '../../base/smaller-next.ts';
import type { Dec } from '../../plug.ts';
import { cmp } from '../../base/dec.ts';
import { cash, whole } from './figure.ts';

const short = (amount: Dec): string => cash(amount).replace(/\.00$/, '');

/**
 * After money left trading: their usual size made smaller, behind the reason. The amount is the only part that can be pressed, and it never leaves the
 * word before it. The line keeps its two rows also while its answer is on its way (`of` null), so that nothing under it moves.
 */
export function SmallerLine({
  of,
  on,
  press,
  chips,
  chosen,
}: {
  of: Smaller | null;
  /** The amount in the field is this one. */ on: boolean;
  press(next: Dec): void;
  /** How the amounts beside the field look here, and one of them that is chosen. */ chips: string;
  chosen?: string;
}) {
  return (
    <div className="smallerLine">
      {of && (
        <>
          <span>{of.whole ? `You took out ${short(of.less)}.` : `${short(of.less)} less is in trading.`}</span>
          <span className={chips}>
            Your usual {cmp(of.usual, '100') < 0 ? short(of.usual) : whole(of.usual)} is now
            <button
              type="button"
              className={on ? chosen : undefined}
              aria-pressed={on}
              aria-label={`${short(of.next)}, smaller size`}
              onClick={() => press(of.next)}
            >
              {short(of.next)}
            </button>
          </span>
        </>
      )}
    </div>
  );
}
