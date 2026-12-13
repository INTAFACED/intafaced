import { QrCode } from '@intafaced/ui/lit/templates';
import { CopyReference } from '../volt/parts';
import { paymentsCopy as c } from './copy';

const isWebAddress = (value: string) => /^https?:\/\//i.test(value);

function AddressQr({ value }: { value: string }) {
  const { t } = c.useCopy();
  return <QrCode value={value} label={t('lk_qrLabel')} failed={t('lk_qrFailed')} size="sm" />;
}

export function LinkAddress({ url }: { url: string }) {
  const { t } = c.useCopy();
  return (
    <div className="lt-stack" data-testid="link-address">
      <CopyReference value={url} what={t('lk_addressWhat')} />
      {isWebAddress(url) && (
        <div className="lt-actions">
          <a className="lt-button lt-button-secondary" href={url} target="_blank" rel="noopener noreferrer">
            {t('lk_open')}
          </a>
        </div>
      )}
      <AddressQr value={url} />
    </div>
  );
}
