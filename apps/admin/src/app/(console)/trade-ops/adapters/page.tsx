import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { DeskPage } from '@/components/trade-ops/desk-page';
import { ReadProblem } from '@/components/trade-ops/blocker-panel';
import { AdaptersRoom } from '@/components/trade-ops/adapters-room';
import { readAdapterStatus } from '@/lib/trade-ops/adapters';

/**
 * SBE (SP-order-02): the SBE consumers from the adapter's own status, read through svc-edge. SBE is an adapter onto the
 * depth tape: it holds no balance and computes no Greeks value, and nothing here does either.
 */
export const dynamic = 'force-dynamic';

export default async function AdaptersPage() {
  requireModulePage('tradeops');
  const { session, config } = await requireFounderPage();
  const status = await readAdapterStatus({ session, config });
  const halves = status.kind === 'ok' ? [status.data.sbe] : [];
  const notOk = halves.flatMap((h) => (h.read === 'ok' ? [] : [h]));
  return (
    <DeskPage
      title="SBE"
      description="The SBE tape consumers, as the adapter reports them. The adapter carries market data only."
      asOf={status.kind === 'ok' ? status.data.asOf : null}
      state={
        status.kind !== 'ok'
          ? status.kind === 'unknown'
            ? 'unknown'
            : 'refused'
          : notOk.length
            ? notOk.some((h) => h.read === 'refused')
              ? 'refused'
              : 'unknown'
            : 'live'
      }
      stateReason={
        status.kind === 'ok' ? notOk.map((h) => h.code).join(', ') || undefined : status.kind === 'unknown' ? status.message : status.code
      }
    >
      {status.kind === 'ok' ? (
        <AdaptersRoom status={status.data} />
      ) : (
        <ReadProblem outcome={status} title="The adapter's status could not be read" />
      )}
    </DeskPage>
  );
}
