/** TRIAL ONLY. Stands in for app/TopSearch: the same key in the bar, opening the new box. */
import { SearchKey } from '@intafaced/ui/app';
import { openBox, useUi } from './ui';
export { useHeldSearch } from '../../app/TopSearch';
import type { Held } from '../../app/TopSearch';

const isMac = /mac|iphone|ipad/i.test(navigator.platform);
export const openTopSearch = () => openBox();
export function TopSearch({ words = 'Find or do anything' }: { held: Held; words?: string }) {
  const { open } = useUi();
  return (
    <div className="tb-search-host">
      <SearchKey className="tb-search" label="Find or do anything" words={words && 'Find or do anything'} kbd={isMac ? '⌘K' : 'Ctrl K'} expanded={open} onPress={() => openBox()} />
    </div>
  );
}
