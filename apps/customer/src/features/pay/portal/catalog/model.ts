import { parseAmount } from '../../../../shared/money';
import {
  priceAmountSchema,
  priceAssetSchema,
  productKeySchema,
  statementDescriptorSchema,
  type ProductCreateInput,
  type ProductImageRules,
  type ProductType,
} from '@intafaced/contracts/merchant-catalog';

export type ProductDraft = {
  name: string;
  type: ProductType;
  unitLabel: string;
  statementDescriptor: string;
  productKey: string;
  eventStartsAt: string;
  eventLocation: string;
  imageId: string | null;
};

export const blankProduct = (): ProductDraft => ({
  name: '',
  type: 'physical',
  unitLabel: '',
  statementDescriptor: '',
  productKey: '',
  eventStartsAt: '',
  eventLocation: '',
  imageId: null,
});

export type DraftProblem = 'nameRequired' | 'descriptorInvalid' | 'keyInvalid' | 'eventInvalid';

export function draftProblem(draft: ProductDraft): DraftProblem | null {
  if (!draft.name.trim()) return 'nameRequired';
  if (draft.productKey.trim() && !productKeySchema.safeParse(draft.productKey).success) return 'keyInvalid';
  if (draft.statementDescriptor.trim() && !statementDescriptorSchema.safeParse(draft.statementDescriptor).success)
    return 'descriptorInvalid';
  if (draft.type === 'event' && (!eventInstant(draft.eventStartsAt) || !draft.eventLocation.trim())) return 'eventInvalid';
  return null;
}

function eventInstant(local: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(local)) return null;
  const at = new Date(local);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

export function productBody(draft: ProductDraft, requestId: string, mode: 'live' | 'test' = 'live'): ProductCreateInput {
  const optional = (value: string) => (value.trim() ? value.trim() : undefined);
  const startsAt = draft.type === 'event' ? eventInstant(draft.eventStartsAt) : null;
  return {
    requestId,
    ...(mode === 'test' ? { mode } : {}),
    name: draft.name.trim(),
    type: draft.type,
    ...(optional(draft.productKey) ? { productKey: draft.productKey.trim() } : {}),
    ...(optional(draft.unitLabel) ? { unitLabel: draft.unitLabel.trim() } : {}),
    ...(optional(draft.statementDescriptor) ? { statementDescriptor: draft.statementDescriptor.trim() } : {}),
    ...(startsAt ? { event: { startsAt, location: draft.eventLocation.trim() } } : {}),
    ...(draft.imageId ? { imageId: draft.imageId } : {}),
  };
}

export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} bytes`;
  if (bytes < 1_000_000) return `${trim(bytes / 1000)} KB`;
  return `${trim(bytes / 1_000_000)} MB`;
}
const trim = (n: number) => (Math.round(n * 10) / 10).toString();

export type ImageCheck =
  { ok: true } | { ok: false; reason: 'rulesUnset' } | { ok: false; reason: 'tooLarge' | 'wrongType'; size: number; max: number };

export function checkImage(file: { size: number; type: string }, rules: ProductImageRules): ImageCheck {
  if (rules.maxBytes === null) return { ok: false, reason: 'rulesUnset' };
  if (!(rules.types as readonly string[]).includes(file.type))
    return { ok: false, reason: 'wrongType', size: file.size, max: rules.maxBytes };
  if (file.size > rules.maxBytes) return { ok: false, reason: 'tooLarge', size: file.size, max: rules.maxBytes };
  return { ok: true };
}

export async function imageRequestId(file: Blob): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  const bytes = digest.slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export interface PriceDraft {
  billing: 'one_time' | 'monthly';
  kind: 'fixed' | 'customer_chosen';
  amount: string;
  minAmount: string;
  maxAmount: string;
  assetId: string;
}

export const blankPrice: PriceDraft = { billing: 'one_time', kind: 'fixed', amount: '', minAmount: '', maxAmount: '', assetId: '' };

export const draftOf = (price: {
  billing: PriceDraft['billing'];
  kind: PriceDraft['kind'];
  amount: string | null;
  minAmount: string | null;
  maxAmount: string | null;
  assetId: string;
}): PriceDraft => ({
  billing: price.billing,
  kind: price.kind,
  amount: price.amount ?? '',
  minAmount: price.minAmount ?? '',
  maxAmount: price.maxAmount ?? '',
  assetId: price.assetId,
});

const positiveAmount = (raw: string) => priceAmountSchema.safeParse(raw).success && parseAmount(raw.trim()) > 0n;

export function priceProblem(draft: PriceDraft): 'amountInvalid' | 'boundsInvalid' | 'assetInvalid' | null {
  if (draft.kind === 'fixed') {
    if (!positiveAmount(draft.amount)) return 'amountInvalid';
  } else {
    if (!positiveAmount(draft.minAmount) || !positiveAmount(draft.maxAmount)) return 'boundsInvalid';
    if (parseAmount(draft.maxAmount.trim()) < parseAmount(draft.minAmount.trim())) return 'boundsInvalid';
  }
  if (!priceAssetSchema.safeParse(draft.assetId).success) return 'assetInvalid';
  return null;
}

export function priceBody(draft: PriceDraft, productId: string) {
  const kind = draft.billing === 'monthly' ? 'fixed' : draft.kind;
  return {
    productId,
    billing: draft.billing,
    kind,
    assetId: draft.assetId.trim(),
    ...(kind === 'fixed' ? { amount: draft.amount.trim() } : { minAmount: draft.minAmount.trim(), maxAmount: draft.maxAmount.trim() }),
  };
}
