import { InfoTip } from '@intafaced/ui/lit';
import { socialCopy } from './social-copy';

export function SocialInfo() {
  const { t } = socialCopy.useCopy();
  return <InfoTip text={t('Info')} label={t('Info label')} data-testid="social-info" />;
}
