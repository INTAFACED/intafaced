import { EmptyState, StateBlock } from '@intafaced/ui/lit';
import { PaperOptionPositions } from '../perps/PaperOptionPositions';
import { isHeldPaperPosition } from '../perps/option-lines';
import { optionsCopy } from './copy';
import { usePaperOptionPositions } from './data';
import { RefusedRegion } from './shared';

export function PositionsTab() {
  const { t } = optionsCopy.useCopy();
  const read = usePaperOptionPositions();
  if (read.status === 'refused') return <RefusedRegion code={read.code} />;
  if (read.status === 'loading' || read.status === 'empty') return <StateBlock kind="loading" rows={3} />;
  if (read.status === 'ready' && !read.data.some(isHeldPaperPosition))
    return <EmptyState title={t('No option positions')} body={t('No option positions body')} />;
  return <PaperOptionPositions />;
}
