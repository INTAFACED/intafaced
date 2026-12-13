import { num, splitNumber } from '../data';

const UNKNOWN = '—';
const HIDDEN_MASK = '••••';
const HIDDEN_NAME = 'Hidden'; // literal-text-ok: a fixed accessible name the app's tests read, not a sentence
const PREFIX = { usd: '$', btc: '₿' } as const;

export function HeroNumber({ value, unit, hidden }: { value: string | null; unit: keyof typeof PREFIX; hidden: boolean }) {
  const shown = splitNumber(unit === 'usd' ? num.money(value) : num.btc(value));
  return (
    <span data-slot="hero-number" data-hidden={hidden || undefined} className="app-hero__figure" dir="ltr" data-ltr="">
      {hidden ? (
        <span aria-label={HIDDEN_NAME}>
          {PREFIX[unit]}
          {HIDDEN_MASK}
        </span>
      ) : value === null ? (
        <span>{UNKNOWN}</span>
      ) : (
        <span role="img" aria-label={shown.text}>
          <span aria-hidden="true">
            {shown.whole}
            {shown.cents ? <span className="app-hero__cents">{shown.cents}</span> : null}
          </span>
        </span>
      )}
    </span>
  );
}
