/** The stops and targets our engine holds for entries that still rest (svc-trade venue/entry-exits.ts), on any market. */
import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { displayAmount, parseAmount } from '../../../shared/money';
import { useVenueRead } from '../../../features/trade/venue/shared-read';
import { useVenueApi } from '../../../features/trade/venue/VenueKit';
import { useBalance } from './desk-view';
import { RefusalAlert, useApproveProtectionAgent, type Refusal } from './VenueProtect';
import { venueProtectCopy } from './venue-protect-copy';

const READ_MS = 5_000;
/** The venue's agents are a heavy read: asked only while an exit waits, and seldom. */
const AGENT_READ_MS = 15_000;

export function useEntryExits(owner: string) {
  const venue = useVenueApi();
  return useVenueRead((signal) => venue.entryExits(owner, signal), `entry-exits:${owner}`, READ_MS);
}

/** Says which position has no stop yet and why, whichever market is open; nothing when no exit waits or failed. */
export function EntryExits({ owner }: { owner: string }) {
  const { t } = venueProtectCopy.useCopy();
  const shown = useBalance();
  const exits = useEntryExits(owner).data?.exits ?? [];
  if (exits.length === 0) return null;
  return (
    <section className="lt-callout" aria-label={t('Entry exits')} data-testid="entry-exits">
      {exits.map((e) => {
        const kind = t(`kind_${e.kind}`).toLowerCase();
        const price = shown(displayAmount(e.triggerPrice));
        const bare = parseAmount(e.unprotected) > 0n;
        return (
          <p key={e.id} role={e.status === 'failed' || bare ? 'alert' : 'status'}>
            {e.status === 'failed'
              ? t('Entry exit failed', { symbol: e.symbol, kind, price, detail: e.failure ?? '' })
              : bare
                ? t('Entry exit unprotected', { symbol: e.symbol, kind, unprotected: shown(e.unprotected) })
                : t('Entry exit waits', { symbol: e.symbol, kind: t(`kind_${e.kind}`), price })}
          </p>
        );
      })}
      {exits.some((e) => e.status === 'waiting') ? <Permission owner={owner} /> : null}
    </section>
  );
}

function Permission({ owner }: { owner: string }) {
  const { t } = venueProtectCopy.useCopy();
  const venue = useVenueApi();
  const approve = useApproveProtectionAgent(owner);
  const agent = useVenueRead((signal) => venue.protectionAgent(owner, signal), `protection-agent:${owner}`, AGENT_READ_MS);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [asking, setAsking] = useState(false);
  if (agent.data?.approved !== false) return null;
  async function ask() {
    setAsking(true);
    setRefusal(await approve());
    setAsking(false);
    agent.reload();
  }
  return (
    <>
      <p>{t('Entry exits unapproved')}</p>
      <Button tone="primary" disabled={asking} aria-busy={asking || undefined} onClick={() => void ask()}>
        {t('Agent approve')}
      </Button>
      <RefusalAlert refusal={refusal} />
    </>
  );
}
