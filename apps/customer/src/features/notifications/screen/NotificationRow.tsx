import { isTestBuild } from '../../../shared/test-build';
import { notifyCopy } from './copy';
import type { Notification } from './notify-api';
import { carriesFigure } from './notify-view';

export function TestFigureTag({ item }: { item: Pick<Notification, 'params'> }) {
  const copy = notifyCopy.useCopy();
  return isTestBuild() && carriesFigure(item) ? (
    <span data-testid="nf-test" className="lt-test" data-slot="status-tag" data-status="test">
      {copy.t('TEST')}
    </span>
  ) : null;
}
