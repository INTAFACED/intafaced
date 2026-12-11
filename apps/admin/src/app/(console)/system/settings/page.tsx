import { EffectiveSettings } from '@/components/effective-settings';
import { FounderOpsShell } from '@/components/founder-ops/shell';
import { loadComplianceStatus } from '@/lib/compliance/server';
import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';
import { isModuleEnabled } from '@/lib/modules';
import { readOperatorEnv } from '@/lib/operator-env';
import { flagOverrides, settingRows } from '@/lib/settings/effective';

export const dynamic = 'force-dynamic';

export default async function PlatformSettingsPage() {
  requireModulePage('merchants');
  await requireFounderPage();
  const deployment = readOperatorEnv();
  const edge = isModuleEnabled('jurisdiction') ? await loadComplianceStatus() : ({ kind: 'module-off' } as const);
  const edgeAsOf = new Date().toISOString();
  return (
    <FounderOpsShell showBadge={false}>
      <EffectiveSettings
        rows={settingRows(process.env)}
        deployment={{ appEnv: deployment.appEnv, drop: String(deployment.drop) }}
        edge={edge}
        edgeAsOf={edgeAsOf}
        flags={flagOverrides(deployment.flagEnv)}
      />
    </FounderOpsShell>
  );
}
