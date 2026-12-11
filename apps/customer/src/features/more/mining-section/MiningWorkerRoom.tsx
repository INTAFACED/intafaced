// volt-room: /mining/workers/:workerId
import { MonitorTemplate } from '@intafaced/ui/lit/templates';
import { miningCopy } from '../mining-copy';
import { moreRoomRoutesCopy } from '../more-room-routes-copy';
import { preservePaperHref } from '../trade-context';

export function MiningWorkerRoom({ invalid, paper }: { invalid: boolean; paper: boolean }) {
  const { t } = moreRoomRoutesCopy.useCopy();
  const scope = miningCopy.useCopy().t('scope');
  return (
    <MonitorTemplate
      title={t('worker')}
      description={scope}
      state={{
        kind: 'empty',
        title: t(invalid ? 'badIdTitle' : 'detailTitle'),
        body: t(invalid ? 'badIdBody' : 'detailBody'),
        action: { label: t('open'), href: preservePaperHref('/mining', paper) },
      }}
      figures={[]}
    />
  );
}
