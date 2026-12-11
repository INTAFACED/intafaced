import { isMessageKey } from '@intafaced/i18n';
import type { NotifyService } from './notify-service.js';

const VENUE_DELISTING_SUBJECT = 'intafaced.trade.venue_delisting.created';
const VENUE_DELISTING_KIND = 'trade.venue_delisting';
const VENUE_DELISTING_KEYS = {
  title: 'notify.trade.venue_delisting.title',
  body: 'notify.trade.venue_delisting.body',
} as const;
const VENUE_DELISTING_COPY_UNSET = 'notify.venue_delisting_copy_unset' as const;

export class VenueDelistingCopyUnsetError extends Error {
  readonly code = VENUE_DELISTING_COPY_UNSET;
  constructor(readonly keys: readonly string[]) {
    super(`${VENUE_DELISTING_COPY_UNSET}: ${keys.join(', ')}`);
    this.name = 'VenueDelistingCopyUnsetError';
  }
}

export interface VenueDelisting {
  readonly symbol: string;
  readonly delistsAt: string;
  readonly noticeKey: string;
}

export async function noticeVenueDelisting(
  notify: NotifyService,
  delisting: VenueDelisting,
  hasCopy: (key: string) => boolean = isMessageKey,
): Promise<{ inserted: boolean }> {
  const missing = [VENUE_DELISTING_KEYS.title, VENUE_DELISTING_KEYS.body].filter((k) => !hasCopy(k));
  if (missing.length > 0) throw new VenueDelistingCopyUnsetError(missing);
  return notify.createSystemNotice({
    kind: VENUE_DELISTING_KIND,
    titleKey: VENUE_DELISTING_KEYS.title,
    bodyKey: VENUE_DELISTING_KEYS.body,
    params: { symbol: delisting.symbol, delistsAt: delisting.delistsAt },
    href: null,
    severity: 'action',
    sourceSubject: VENUE_DELISTING_SUBJECT,
    sourceIdempotencyKey: delisting.noticeKey,
  });
}
