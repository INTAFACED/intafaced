/** Several targets on the phone and on Home: each its price, the percent of the trade it closes there, and what that part makes. */
import type { JSX } from 'react';
import type { Dec, Preview } from '../../plug.ts';
import type { Counts } from '../../base/command/field-number.ts';
import { cmp, isDec } from '../../base/dec.ts';
import { holds, leftWords, type TargetField } from '../../base/targets.ts';
import type { Targets } from '../../base/use-targets.ts';
import { makes } from './cents.ts';
import { tone } from './figure.ts';
import { useNumber } from './number.ts';

function Typed({
  value,
  set,
  name,
  here,
  counts,
}: {
  value: string;
  set: (to: string) => void;
  name: string;
  here?: () => void;
  counts?: Counts;
}): JSX.Element {
  const typed = useNumber(value, set, { counts });
  return (
    <input
      value={typed.value}
      inputMode="decimal"
      autoComplete="off"
      spellCheck={false}
      enterKeyHint="done"
      aria-label={name}
      onFocus={(e) => {
        e.currentTarget.select();
        here?.();
      }}
      onChange={typed.onChange}
      onBlur={typed.left}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}
const same = (a: Dec, b: string): boolean => isDec(b) && cmp(a, b) === 0;
export function TargetList({
  targets,
  parts,
  here,
  on,
  near,
}: {
  targets: Targets;
  parts: Preview['targets'];
  /** The price of now, which tells 58.068 from 58,068. */
  near: Dec | null | undefined;
  here?: () => void;
  /** On an open trade: those the exchange holds. Every other row says that it isn't set yet. */
  on?: { readonly standing: readonly TargetField[] | undefined };
}): JSX.Element {
  const left = leftWords(targets.left);
  return (
    <div className="targetList">
      {targets.fields.map((one, i) => {
        const { at, percent } = one,
          part = parts?.find((x) => same(x.at, at)),
          made = part?.makes,
          yet = !!on && !holds(on.standing, one);
        return (
          <div className="targetLine" key={i}>
            <label>
              <span>
                Take profit {i + 1}
                <small className={made ? tone(made) : ''}>
                  {made ? makes(made) : '–'}
                  {made && part?.ahead ? ' from now' : ''}
                </small>
                {yet ? <small>Not set yet</small> : null}
              </span>
              <Typed
                name={`Take profit ${i + 1}, a price${yet ? ', not set yet' : ''}`}
                value={at}
                counts={{ near }}
                set={(to) => targets.set(i, { at: to })}
                {...(here ? { here } : {})}
              />
            </label>
            <label className="much">
              <Typed name={`Take profit ${i + 1}, how much it closes`} value={percent} set={(to) => targets.set(i, { percent: to })} />
              <span>%</span>
            </label>
            <button type="button" aria-label={`Remove take profit ${i + 1}`} onClick={() => targets.drop(i)}>
              ×
            </button>
          </div>
        );
      })}
      {left ? <small className="targetRest">{left} has no take profit.</small> : null}
    </div>
  );
}
/** One more, under the target there is. */
export const MoreTargets = ({ targets, at }: { targets: Targets; at: Dec | null }): JSX.Element | null =>
  targets.offered && !targets.full && (targets.fields.length > 0 || at) ? (
    <button type="button" className="targetMore" onClick={() => targets.more(at ?? '')}>
      + Add take profit
    </button>
  ) : null;
