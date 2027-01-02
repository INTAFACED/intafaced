/** Several targets: each its price, the percent of the trade it closes there and a way to take it off. In the ticket and beside an open position alike. */
import type { JSX } from 'react';
import type { Dec, Market, Preview } from '../../../plug';
import { leftWords } from '../../../base/targets';
import type { Targets } from '../../../base/use-targets';
import { Field } from '../look';
import { makes, Pair, price, tone, units } from '../core';

export function TargetRow({
  i,
  targets,
  step,
  near,
}: {
  i: number;
  targets: Targets;
  step: (at: string) => Dec;
  /** The price of now. */ near: Dec | null | undefined;
}) {
  const { at, percent } = targets.fields[i]!,
    name = `Take profit ${i + 1}`;
  return (
    <div className="targetRow">
      <Field label={name} step={step(at)} value={at} change={(to) => targets.set(i, { at: to })} counts={{ near }} />
      <Field label="Closes" unit="%" step="5" range={['0', '100']} value={percent} change={(to) => targets.set(i, { percent: to })} />
      <button type="button" className="minor" aria-label={`Take off ${name.toLowerCase()}`} onClick={() => targets.drop(i)}>
        ×
      </button>
    </div>
  );
}
/** What none of them closes. More than all of it is for the engine to refuse in words. */
export function TargetsLeft({ targets }: { targets: Targets }): JSX.Element | null {
  const left = leftWords(targets.left);
  return targets.fields.length > 0 && left ? <small>{left} has no take profit</small> : null;
}
/** Each with what it makes by itself. */
export function TargetResults({ list, m }: { list: NonNullable<Preview['targets']>; m: Market | undefined }) {
  const each = list.map((one) => (
    <Pair key={one.at} name={`${units(one.size)} at take profit ${price(one.at, m)}${one.ahead ? ' · from now' : ''}`}>
      <span className={one.makes === null ? '' : tone(one.makes)}>{one.makes === null ? 'Unknown' : makes(one.makes)}</span>
    </Pair>
  ));
  return <>{each}</>;
}
