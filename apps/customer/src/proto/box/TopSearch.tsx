import { SearchKey } from '@intafaced/ui/app';
import { openTopSearch as openAppTopSearch, type Held } from '../../app/TopSearch';
import { getWorld } from './store';
import { openBox, useUi } from './ui';
export { useHeldSearch } from '../../app/TopSearch';

const isMac = /mac|iphone|ipad/i.test(navigator.platform);
export const openTopSearch = () => {
  if (getWorld().ready) openBox();
  else openAppTopSearch();
};
export function TopSearch({ words = 'Find or do anything' }: { held: Held; words?: string }) {
  const { open } = useUi();
  return (
    <div className="tb-search-host">
      <SearchKey
        className="tb-search"
        label="Find or do anything"
        words={words && 'Find or do anything'}
        kbd={isMac ? '⌘K' : 'Ctrl K'}
        expanded={open}
        onPress={() => openBox()}
      />
    </div>
  );
}
