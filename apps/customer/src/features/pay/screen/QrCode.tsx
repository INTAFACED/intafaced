import { QrCode as KitQrCode } from '@intafaced/ui/lit/templates';
import { personalCopy } from './personal-copy';

export function QrCode({ value }: { value: string }) {
  const { t } = personalCopy.useCopy();
  return <KitQrCode value={value} label={t('qrLabel')} failed={t('qrFailed')} marks={{ 'data-testid': 'pay-qr' }} />;
}
