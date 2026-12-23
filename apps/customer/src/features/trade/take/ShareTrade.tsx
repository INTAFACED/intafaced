import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Sheet, TextField } from '@intafaced/ui/lit/templates';
import { usePractice } from '../../../shared/practice';
import { sharedTradePath } from '../../../shared/shared-trade';
import { uiCopy } from '../../../shared/ui-copy';
import { useSummit } from '../screen/summit/summit-context';
import { deskName } from '../venue/desk-name';
import { useVenueRead } from '../venue/shared-read';
import { useVenueApi } from '../venue/venue-words';
import { codeOf, type OwnTrade } from './own';
import { takeCopy } from './take-copy';

const EVERY_MS = 30_000;

export function ShareTrade({ owner, own, onClose }: { owner: string; own: OwnTrade; onClose: () => void }) {
  const { t } = takeCopy.useCopy();
  const ui = uiCopy.useCopy();
  const venue = useVenueApi();
  const practice = usePractice();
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
        <p>{t(practice ? 'Share practice' : 'Share warning')}</p>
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
