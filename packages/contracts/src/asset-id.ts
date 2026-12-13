import { z } from 'zod';

export const assetIdSchema = z.string().brand<'AssetId'>();
export type AssetId = z.infer<typeof assetIdSchema>;

export function asAssetId(value: string): AssetId {
  return assetIdSchema.parse(value);
}
