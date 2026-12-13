import { EmptyState } from '@intafaced/ui/lit';
import { optionsCopy } from './copy';

export function PositionsTab() {
  const { t } = optionsCopy.useCopy();
  return <EmptyState title={t('Positions not published')} body={t('Positions blocker')} />;
}
