import Link from 'next/link';
import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { KillSwitchBoard } from '@/components/kill-switch-board';
import { readKillSwitches } from '@/lib/control-plane-client';
import { readConsoleStatus } from '@/lib/console-status';
import { moduleKillBlockedReason } from '@/lib/desk/module-kill-model';
import { readOperatorEnv } from '@/lib/operator-env';

export default async function KillSwitchesPage() {
  requireModulePage('killswitches');
  const { session } = await requireFounderPage();
  const env = readOperatorEnv();
  const controlPlane = await readKillSwitches(session);
  return (
    <>
      <nav aria-label="Whole-platform views">
        <Link href="/health">Module health: volume, failures and the oldest waiting item per module</Link>
      </nav>
      <KillSwitchBoard
        drop={env.drop}
        flagEnv={env.flagEnv}
        initialControlPlane={controlPlane}
        moduleWritesBlocked={moduleKillBlockedReason(readConsoleStatus())}
        userId={session.userId}
      />
    </>
  );
}
