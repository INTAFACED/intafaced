import { requireFounderPage } from '@/lib/founder-page';
import { DeskPage } from '@/components/trade-ops/desk-page';
import { PositionsBoard } from '@/components/trade-ops/positions-board';

export const dynamic = 'force-dynamic';

export default async function PositionsPage() {
  await requireFounderPage();
  return (
    <DeskPage title="Positions" description="Look up a user's positions, their size, entry price and status. Every lookup is audited.">
      <PositionsBoard />
    </DeskPage>
  );
}
