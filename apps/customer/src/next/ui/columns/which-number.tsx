/** "1.000" in a field: the two amounts it can mean, each one press. Until one of them is pressed or typed, the field holds no amount. */
import { useEffect, useRef, type ChangeEvent, type JSX } from 'react';
import { chosenIn, fieldReads, unsureIn, type Counts } from '../../base/command/field-number.ts';
import { grouped, useNumber } from './number.ts';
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

/**
 * A field for an amount of money, whole: what its input needs, and the question to put under it. `value` holds an amount only once there is no doubt.
 * `counts`: dollars, unless it says otherwise. Null: a number with one reading, as a percent.
 */
export function useAmount(
  value: string,
  set: (t: string) => void,
  {
    counts = 'dollars',
    unit = '$',
    group = false,
    words = false,
  }: { counts?: Counts | null; unit?: string | undefined; group?: boolean; /** "250m" and "44k" may be typed. */ words?: boolean } = {},
): {
  readonly field: {
    readonly value: string;
    readonly inputMode: 'decimal';
    readonly autoComplete: 'off';
    onChange(e: ChangeEvent<HTMLInputElement>): void;
    onBlur(): void;
  };
  readonly which: JSX.Element | null;
  /** It waits for that answer, so nothing else is wrong with it yet. */ readonly asks: boolean;
} {
  const typed = useNumber(value, set, { group, words, counts: counts ?? undefined }),
    dollars = counts === 'dollars',
    were = useRef(dollars);
  // "1.000" percent or ether is one, and may be a thousand once the same field counts dollars.
  useEffect(() => {
    const turned = dollars && !were.current;
    were.current = dollars;
    if (turned && fieldReads(value, 'dollars') !== value) set(fieldReads(value, 'dollars'));
  });
  return {
    field: { value: typed.value, inputMode: 'decimal', autoComplete: 'off', onChange: typed.onChange, onBlur: typed.left },
    which: <WhichNumber value={value} pick={set} unit={unit} />,
    asks: unsureIn(value) !== null,
  };
}
