import { AgentsFleetDesk } from '@/components/agents-fleet-desk';
import { AgentsOutsideDesk } from '@/components/agents-outside-desk';
import '@/components/desk.css';
import { requireFounderPage } from '@/lib/founder-page';
import { requireModulePage } from '@/lib/module-page-guard';

export const dynamic = 'force-dynamic';

export default async function Page() {
  requireModulePage('more-ops');
  const founder = await requireFounderPage();
  return (
    <>
      <AgentsFleetDesk csrf={founder.session.csrf} />
      <AgentsOutsideDesk csrf={founder.session.csrf} />
      <p className="dk-muted">
        <a href="/more-ops/agents/log">Agent action log</a>
        {' · '}
        <a href="/more-ops/agents/alerts">Agent alerts</a>
      </p>
    </>
  );
}
