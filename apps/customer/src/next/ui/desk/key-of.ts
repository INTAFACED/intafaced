import { listed } from '../../base/keys';
import { useStored } from './core';
import { defaults, keysOf } from './shortcuts';

/** The key that does the same as a button, for its title: " · ⇧ X". Nothing where the person gave it none or turned the keys off. */
export function useKeyOf(): (action: string) => string {
  const [on] = useStored('keys-enabled', true),
    [saved] = useStored('keys', defaults),
    keys = keysOf(saved);
  return (action) => (on && keys[action] ? ' · ' + listed(keys[action]) : '');
}
