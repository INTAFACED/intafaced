import { Empty } from '../../volt/parts';
import { accountCopy } from '../account/copy';

export function NotPlatform() {
  const { t } = accountCopy.useCopy();
  return (
    <Empty
      title={t('netNotPlatformTitle')}
      action={
        <a className="lt-link" href="/pay/merchant">
          {t('backOverview')}
        </a>
      }
    >
      {t('netNotPlatformBody')}
    </Empty>
  );
}
