import { useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { displayAmount, parseAmount } from '../../../../shared/money';
import { useAccountPollMs, useVenueRead } from '../../venue/shared-read';
import { useVenueApi } from '../../venue/VenueKit';
import { useBalance } from './desk-view';
import { RefusalAlert, useApproveProtectionAgent, type Refusal } from './VenueProtect';
import { venueProtectCopy } from './venue-protect-copy';
import { deskName } from '../../venue/desk-name';

const READ_MS = 5_000;
const AGENT_READ_MS = 15_000;

export function useEntryExits(owner: string) {
  const venue = useVenueApi();
  const pollMs = Math.max(READ_MS, useAccountPollMs(owner));
  return useVenueRead((signal) => venue.entryExits(owner, signal), `entry-exits:${owner}`, pollMs, undefined, READ_MS);
}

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
              ? t('Entry exit failed', { symbol: deskName(e.symbol), kind, price, detail: e.failure ?? '' })
              : bare
                ? t('Entry exit unprotected', { symbol: deskName(e.symbol), kind, unprotected: shown(e.unprotected) })
                : t(e.venueHolds ? 'Entry exit held' : 'Entry exit waits', {
                    symbol: deskName(e.symbol),
                    kind: t(`kind_${e.kind}`),
                    price,
                  })}
          </p>
        );
      })}
      {exits.some((e) => e.status === 'waiting') ? (
        <Permission owner={owner} parts={exits.every((e) => e.status !== 'waiting' || e.venueHolds === true)} />
      ) : null}
    </section>
  );
}

function Permission({ owner, parts }: { owner: string; parts: boolean }) {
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
      <p>{t(parts ? 'Entry exits parts' : 'Entry exits unapproved')}</p>
      <Button tone="primary" disabled={asking} aria-busy={asking || undefined} onClick={() => void ask()}>
        {t('Agent approve')}
      </Button>
      <RefusalAlert refusal={refusal} />
    </>
  );
}
