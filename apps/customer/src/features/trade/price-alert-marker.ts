import { z } from 'zod';

const markerSchema = z.object({
  requestId: z.string().guid(),
  action: z.enum(['create', 'cancel', 'check']),
  marketId: z.string().min(1).max(64),
  alertId: z.string().guid().nullable(),
  createdAt: z.string().datetime({ offset: true }),
});
export type Marker = z.infer<typeof markerSchema>;
export type Stored = { marker: Marker | null; failed: boolean };
export const storageKey = (userId: string) => 'intafaced.customer.alert-unconfirmed.v1:' + userId;
export function readMarker(key: string): Stored {
  try {
    const raw = localStorage.getItem(key);
    return { marker: raw === null ? null : markerSchema.parse(JSON.parse(raw)), failed: false };
  } catch {
    return { marker: null, failed: true };
  }
}
