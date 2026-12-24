import { Button } from '@intafaced/ui/lit';
import type { useVenueApi, useWhenConnected } from '../../venue/VenueKit';
import { keys, type PreparedAnswer, type VenueUp } from '../../venue-api';
import { roomCopy } from './copy';
import { failed, type Failure } from './guard';
import { InfoNote } from './notes';

type Typed = PreparedAnswer['prepared']['typedData'];

type Signed = { ok: true; signature: string } | { ok: false; failure: Failure };

export async function approveBuilder(
  venue: ReturnType<typeof useVenueApi>,
  connected: ReturnType<typeof useWhenConnected>,
  builder: VenueUp['builder'],
  owner: string | null,
  draft: string,
  sign: (typed: Typed) => Promise<Signed>,
  unapproved: string,
): Promise<Failure | null> {
  if (!builder || !owner) return failed(unapproved);
  const prepared = await connected(() =>
    venue.prepare({
      owner,
      intent: { kind: 'approve_builder_fee', builder: builder.address, maxFeeBps: builder.feeBps },
      actionKey: keys.builderApproval(owner, builder.address, builder.feeBps, undefined, draft),
    }),
  );
  if (!prepared.ok) return prepared;
  if (prepared.data.lastOutcome?.definite && prepared.data.lastOutcome.accepted) return null;
  const signed = await sign(prepared.data.prepared.typedData);
  if (!signed.ok) return signed.failure;
  const signature = { digest: prepared.data.prepared.digest, signature: signed.signature, signedBy: owner };
  const sent = await connected(() => venue.submit(prepared.data.actionKey, signature));
  if (!sent.ok) return sent;
  return sent.data.outcome.definite && sent.data.outcome.accepted ? null : failed(unapproved);
}

export function agentRows(
  venue: { name: string; owner: string; agentName: string; agentAddress: string; validUntil?: string | null },
  t: ReturnType<typeof roomCopy.useCopy>['t'],
) {
  return [
    { label: t('Trades on'), value: t('Your {venue} account {owner}', { venue: venue.name, owner: venue.owner }) },
    { label: t('Agent permission'), value: `${venue.agentName} ${venue.agentAddress}` },
    ...(venue.validUntil ? [{ label: t('Permission expires'), value: venue.validUntil }] : []),
  ];
}

export function PermissionPrompt({
  revoke,
  renew,
  disabled,
  onSign,
}: {
  revoke: boolean;
  renew: boolean;
  disabled: boolean;
  onSign: () => void;
}) {
  const { t } = roomCopy.useCopy();
  return (
    <div className="lt-actions">
      <InfoNote>
        {revoke
          ? t('Our server stopped signing. Revoke the old agent permission on the venue with your wallet.')
          : renew
            ? t('Your agent permission is nearing its end date. Sign the new one before it ends so the bot keeps running.')
            : t('Nothing is placed until your wallet signs the agent permission.')}
      </InfoNote>
      <Button tone="primary" onClick={onSign} disabled={disabled}>
        {revoke ? t('Revoke the agent permission on the venue') : renew ? t('Renew the agent permission') : t('Sign the agent permission')}
      </Button>
    </div>
  );
}
