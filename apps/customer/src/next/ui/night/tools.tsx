/** What a person sets here: when they come back. */
import { useState } from 'react';
import type { Night } from '../../night';
import { Icon } from './art';
import { useShown } from './use-night';

/** On the clock of this computer. What is no time of day goes back to what it was. */
export function Until({ night }: { night: Night }) {
  const { clock } = useShown(night, 'until');
  const [typed, setTyped] = useState<string | null>(null);
  const [invalid, warn] = useState(false);
  const keep = (): void => {
    if (typed !== null) {
      const value = typed.replace(/^(\d{1,2})(\d{2})$/, '$1:$2');
      warn(!night.comeBack(value));
    }
    setTyped(null);
  };
  return (
    <label className="until">
      <Icon of="moon" />
      <span>Back at</span>
      <input
        value={typed ?? clock}
        inputMode="numeric"
        maxLength={5}
        aria-label="Back at, the time on this computer"
        onChange={(e) => setTyped(e.target.value)}
        onFocus={(e) => {
          warn(false);
          e.target.select();
        }}
        onBlur={keep}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setTyped(null);
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      {invalid && (
        <span className="time-error amber" role="alert">
          Use a time like 07:00. I kept {clock}.
        </span>
      )}
    </label>
  );
}
