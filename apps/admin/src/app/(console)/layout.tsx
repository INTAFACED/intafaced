import type { ReactNode } from 'react';
import { CommandPalette } from '@/components/command-palette';
import { ConsoleControls } from '@/components/console-controls';
import { ConsoleModeBanner } from '@/components/console-mode-banner';
import { ConsoleSearch } from '@/components/console-search';
import { Nav } from '@/components/nav';
import { FounderSessionBar } from '@/components/founder-session-bar';
import { StaffHeartbeat } from '@/components/support-staff-heartbeat';
import { loadConsoleMode } from '@/lib/console-mode/server';
import { requireFounderPage } from '@/lib/founder-page';
import { enabledModuleIds } from '@/lib/modules';
import { modulesFor } from '@/lib/operator-access';

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const founder = await requireFounderPage();
  const { session } = founder;
  const modules = modulesFor(founder.operator, enabledModuleIds());
  const consoleMode = await loadConsoleMode(founder);
  return (
    <div className="adm-shell">
      {modules.includes('support') && <StaffHeartbeat />}
      <header className="adm-topbar">
        <a className="adm-brand" href="/" data-testid="console-home-link">
          <span className="adm-lockup" role="img" aria-label="INTAFACED" />
          <small>Founder console</small>
        </a>
        <Nav modules={modules} />
        <span className="adm-topbar__spacer" />
        <ConsoleSearch />
        <CommandPalette modules={modules} />
        <FounderSessionBar csrf={session.csrf} userId={session.userId} expiresAt={session.expiresAt} />
      </header>
      <main className="adm-main">
        <ConsoleControls>
          <ConsoleModeBanner view={consoleMode.view} />
          {children}
        </ConsoleControls>
      </main>
    </div>
  );
}
