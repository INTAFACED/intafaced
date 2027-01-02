import type { Plug } from '../plug';
import type { Checked } from '../plug/checks';
import { NOT_YET } from './known';
import { useLive } from './use-live';

/** Null: not read, or no list was ever sent with a closed trade, so there is nothing to compare. */
export function useChecked(plug: Pick<Plug, 'checks'>): Checked | null {
  const now = useLive(plug.checks?.read ?? NOT_YET);
  return 'value' in now && now.value.size ? now.value : null;
}
