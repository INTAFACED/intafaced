import { z } from 'zod';

const markerSchema = z.object({
  kind: z.string(),
  id: z.string(),
  symbol: z.string(),
  operation: z.string().optional(),
  clientCloseId: z.string().optional(),
  startedAt: z.number(),
});
export type Marker = z.infer<typeof markerSchema>;
export function readMarker(key: string) {
  try {
    const wire = localStorage.getItem(key);
    if (!wire) return { pending: null, blocked: false, available: true };
    const parsed = markerSchema.safeParse(JSON.parse(wire));
    return { pending: parsed.success ? parsed.data : null, blocked: true, available: true };
  } catch {
    return { pending: null, blocked: true, available: false };
  }
}
