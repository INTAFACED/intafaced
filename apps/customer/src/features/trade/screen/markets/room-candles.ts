import type { VenueSpan } from '../../../../data/venue-day';

export const SPANS = ['24h', '7d', '30d'] as const;
export type Span = (typeof SPANS)[number];

export const READ: Record<Span, VenueSpan> = { '24h': '1d', '7d': '7d', '30d': '30d' };
