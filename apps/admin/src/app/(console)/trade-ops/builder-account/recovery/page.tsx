import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { DeskPage } from '@/components/trade-ops/desk-page';
import { ReadProblem } from '@/components/trade-ops/blocker-panel';
import { BuilderRecovery } from '@/components/trade-ops/builder-recovery';
import { readBuilderRecovery } from '@/lib/trade-ops/builder-recovery';

export const dynamic = 'force-dynamic';

export default async function BuilderRecoveryPage() {
  requireModulePage('tradeops');
  const { session, config } = await requireFounderPage();
  const read = await readBuilderRecovery({ session, config });
  return (
    <DeskPage
      title="Builder address recovery"
      description="How our builder address is recovered if the founder's passkey is lost, and when that was last tested, from the console's record."
      asOf={read.kind === 'ok' ? read.data.asOf : read.asOf}
      state={read.kind === 'ok' ? (read.data.record ? 'live' : 'unknown') : read.kind === 'unknown' ? 'unknown' : 'refused'}
      stateReason={
        read.kind === 'ok' ? (read.data.record ? undefined : 'No recovery recorded') : read.kind === 'unknown' ? read.message : read.code
      }
    >
      {read.kind === 'ok' ? (
        <BuilderRecovery initial={read.data} />
      ) : (
        <ReadProblem outcome={read} title="The builder address recovery could not be read" />
      )}
    </DeskPage>
  );
}
