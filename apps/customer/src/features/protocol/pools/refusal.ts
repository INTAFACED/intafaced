import { usePreferences } from '../../../shared/preferences';
import { explorerCopy, type ExplorerTranslate } from '../explorer/copy';

export function useExplorerWords(): ExplorerTranslate {
  const { language } = usePreferences();
  return explorerCopy.forLocale(language).t;
}
