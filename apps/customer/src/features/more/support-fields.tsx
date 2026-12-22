import { useAppProduct } from '@intafaced/ui/product';
import type { SupportFields } from './support-field-types';
import { DESK_FIELDS } from './support-fields-desk';
import { PHONE_FIELDS } from './support-fields-phone';

export function useSupportFields(): SupportFields {
  return useAppProduct() === 'desktop' ? DESK_FIELDS : PHONE_FIELDS;
}
