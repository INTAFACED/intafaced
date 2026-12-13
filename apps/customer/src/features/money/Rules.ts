import type { CategoryPrefRow } from '../notifications';
import type { rulesCopy } from './rules-copy';
import { withCode } from '../../shared/reference';

type Copy = ReturnType<typeof rulesCopy.useCopy>['t'];

export function choiceWords(t: Copy, row: CategoryPrefRow | undefined) {
  if (!row) return t('choiceUnknown');
  if (row.notConnected) return withCode(t('choiceNotConnected'), row.notConnected, (code) => t('reference', { code }));
  if (!row.configured) return t('choicePlatformOff');
  if (row.locked) return t('choiceLocked');
  return row.enabled ? t('choiceOn') : t('choiceOff');
}
