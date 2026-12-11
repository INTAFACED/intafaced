import type { PricedProduct } from '@intafaced/contracts/merchant-catalog';
import { Button } from '@intafaced/ui/lit';
import { useResource } from '../../../../shared/resource';
import type { PortalApi } from '../api';
import { Loading, SelectField } from '../volt/parts';
import { catalogCopy as c } from './copy';
import { priceWords } from './Prices';

export function LinkPricePicker({
  portal,
  value,
  onChange,
  disabled,
}: {
  portal: PortalApi;
  value: string;
  onChange: (choice: PricedProduct | null) => void;
  disabled?: boolean;
}) {
  const { t } = c.useCopy();
  const { resource, reload } = useResource((signal) => portal.linkPriceChoices(signal), 'portal:catalog:link-prices');
  if (resource.status === 'loading') return <Loading />;
  if (resource.status === 'failed')
    return (
      <div className="lt-field">
        <span>{t('linkPrice')}</span>
        <p className="lt-muted" role="note">
          {t('linkPriceUnreadable', { reason: resource.failure.message })}{' '}
          <Button tone="quiet" onClick={reload}>
            {t('linkPriceRetry')}
          </Button>
        </p>
      </div>
    );
  const choices = resource.data.items;
  if (choices.length === 0 && !value) return <p className="lt-muted">{t('linkPriceNoChoices')}</p>;
  const kept = value && !choices.some((choice) => choice.price.id === value) ? [[value, t('linkPriceKept')] as const] : [];
  return (
    <SelectField
      label={t('linkPrice')}
      hint={resource.data.more ? `${t('linkPriceHint')} ${t('linkPriceMore', { count: choices.length })}` : t('linkPriceHint')}
      value={value}
      disabled={disabled}
      onChange={(id) => (id === value ? undefined : onChange(choices.find((choice) => choice.price.id === id) ?? null))}
      options={[
        ['', t('linkPriceNone')],
        ...kept,
        ...choices.map(
          (choice) => [choice.price.id, t('linkPriceOption', { product: choice.product.name, price: priceWords(choice.price) })] as const,
        ),
      ]}
    />
  );
}
