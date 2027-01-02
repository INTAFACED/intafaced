/** "1.000" in a field: the two amounts it can mean, each one press. Until one of them is pressed or typed, the field holds no amount. */
import type { JSX } from 'react';
import { chosenIn, unsureIn } from '../../base/command/field-number.ts';
import { grouped } from './number.ts';
import './which-number.css';

export function WhichNumber({
  value,
  pick,
  unit = '',
}: {
  value: string;
  pick(amount: string): void;
  /** What the field counts, unless the person typed it beside the number. */ unit?: string | undefined;
}): JSX.Element | null {
  const two = unsureIn(value);
  const says = (one: string): string => {
    const whole = grouped(one),
      // Of dollars "1.5" is $1.50.
      n = /\.\d$/.test(whole) && (unit === '$' || value.includes('$')) ? `${whole}0` : whole;
    if (/[$a-z]/i.test(value)) return chosenIn(value, n).trim();
    return unit === '$' ? `$${n}` : `${n}${unit ? ` ${unit}` : ''}`;
  };
  return (
    two && (
      <div className="which-number" role="group" aria-label="Which amount do you mean?">
        <span role="alert">Which amount do you mean?</span>
        {two.map((one) => (
          <button
            key={one}
            type="button"
            // The cursor stays in the field, so that Enter goes on from there.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => pick(chosenIn(value, one))}
          >
            {says(one)}
          </button>
        ))}
      </div>
    )
  );
}
