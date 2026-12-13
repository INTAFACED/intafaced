import { z } from 'zod';

export const HOME_TILES_NAMESPACE = 'home.tiles' as const;

export const HOME_TILES_MAX = 40;

const tileId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/, 'tile id');
const uniqueIds = z
  .array(tileId)
  .max(HOME_TILES_MAX)
  .refine((ids) => new Set(ids).size === ids.length, 'each tile once');

export const homeTilesValueSchema = z
  .object({
    order: uniqueIds,
    hidden: uniqueIds,
  })
  .strict();
export type HomeTilesValue = z.infer<typeof homeTilesValueSchema>;

export const homeTilesPreferenceSchema = z
  .object({ namespace: z.literal(HOME_TILES_NAMESPACE), version: z.number().int(), value: homeTilesValueSchema.nullable() })
  .strict();
export type HomeTilesPreference = z.infer<typeof homeTilesPreferenceSchema>;

export function homeTilesRequestId(userId: string, ifVersion: number, value: HomeTilesValue): string {
  return `home-tiles:${userId.toLowerCase()}:${ifVersion}:${layoutDigest(value)}`;
}

function layoutDigest(value: HomeTilesValue): string {
  const text = `${value.order.join(',')}|${value.hidden.join(',')}`;
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}
