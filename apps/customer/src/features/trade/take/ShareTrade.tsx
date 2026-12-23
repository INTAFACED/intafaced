import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Sheet, TextField } from '@intafaced/ui/lit/templates';
import type { ApiResult } from '../../../shared/api';
import { sharedTradePath } from '../../../shared/shared-trade';
import { uiCopy } from '../../../shared/ui-copy';
import { useSummit } from '../screen/summit/summit-context';
import { deskName } from '../venue/desk-name';
import { useVenueRead } from '../venue/shared-read';
import { useVenueApi } from '../venue/venue-words';
import type { VenueApi } from '../venue-api';
import { pack } from './code';
import { claimOf, runsOf } from './record';
import { takeCopy } from './take-copy';

/** Which trade of mine: an open position, or a closed trade by the moment it closed. */
export interface OwnTrade {
  readonly symbol: string;
  readonly side: 'long' | 'short';
  readonly openedAt: string | null;
  readonly closedAt: string | null;
}

const EVERY_MS = 30_000;
const DAY_MS = 86_400_000;

/** The code of one of my trades, or null when the exchange's record no longer holds its opening. */
async function codeOf(venue: VenueApi, owner: string, own: OwnTrade, signal: AbortSignal): Promise<ApiResult<{ code: string | null }>> {
  const status = await venue.status(signal);
  if (!status.ok) return status;
  if (!status.data.enabled || !status.data.available) return { ok: true, data: { code: null } };
  const now = Date.now();
  const starts = own.openedAt === null ? [now - 7 * DAY_MS, now - 90 * DAY_MS, 0] : [Date.parse(own.openedAt) - 1];
  for (const start of starts) {
    const fills = await venue.fills(owner, new Date(start).toISOString(), signal);
    if (!fills.ok) return fills;
    const closedAt = own.closedAt === null ? null : Date.parse(own.closedAt);
    const run = runsOf(fills.data.value, own.symbol).findLast((r) => r.side === own.side && r.closedAt === closedAt && !r.torn);
    if (run) return { ok: true, data: { code: pack(claimOf(run, { venue: status.data.venue.id, owner })) } };
  }
  return { ok: true, data: { code: null } };
}

export function ShareTrade({ owner, own, onClose }: { owner: string; own: OwnTrade; onClose: () => void }) {
  const { t } = takeCopy.useCopy();
  const ui = uiCopy.useCopy();
  const venue = useVenueApi();
  const summit = useSummit() || undefined;
  const [copied, setCopied] = useState<'yes' | 'by_hand' | null>(null);
  const read = useVenueRead((signal) => codeOf(venue, owner, own, signal), `share:${owner}:${own.symbol}:${own.closedAt}`, EVERY_MS);
  const code = read.data?.code ?? null;
  const link = code === null ? null : `${location.origin}${sharedTradePath(code)}`;
  const copy = async () => {
    if (link === null) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied('yes');
    } catch {
      setCopied('by_hand');
    }
  };
  return (
    <Sheet
      open
      title={`${t('Share title')}: ${deskName(own.symbol)}`}
      onClose={onClose}
      closeLabel={ui.t('closeDialog')}
      closeLang={ui.languageFor('closeDialog')}
      testId="share-trade"
      footer={
        <div className="lt-stack" data-order-first={summit}>
          <div className="lt-row">
            <Button tone="primary" data-autofocus="" aria-disabled={link === null} onClick={() => void copy()}>
              {t('Copy link')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="lt-stack" data-order-first={summit}>
        <p>{t('Share warning')}</p>
        <p className="lt-hint">{t('Share shows')}</p>
        <p className="lt-note" role="status" data-testid="share-trade-says">
          {copied === 'yes'
            ? t('Copied')
            : copied === 'by_hand'
              ? t('Copy by hand')
              : read.data !== null
                ? code === null
                  ? t('Share gone')
                  : ''
                : t(read.failure ? 'Share unread' : 'Finding')}
        </p>
        {copied === 'by_hand' && link !== null ? (
          <TextField label={t('Link')} value={link} readOnly onChange={() => undefined} onFocus={(event) => event.currentTarget.select()} />
        ) : null}
      </div>
    </Sheet>
  );
}
