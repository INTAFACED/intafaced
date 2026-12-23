import { Fragment, type ReactNode } from 'react';
import { copy, t as copyText, Text } from './copy';
import { Page, Panel, EmptyState } from '../../shared/ui';
import { useSession } from '../session';
import { useProduct } from '../../shared/product';
import { AcademyReaderRoom } from './academy-reader/AcademyReaderRoom';
import { AgentsRoom } from './agents-room/AgentsRoom';
import { OwnAgentRoom } from './agent-room/OwnAgentRoom';
import { NewAgent, ownAgentId } from './AgentBuilder';
import { AgentConnect } from './AgentConnect';
import { Support } from './Support';
import { MiningRoom } from './mining-room/MiningRoom';
import { MiningRewardsRoom } from './mining-section/MiningRewardsRoom';
import { MiningStatusRoom } from './mining-section/MiningStatusRoom';
import { MiningWorkersRoom } from './mining-section/MiningWorkersRoom';
import { PaperRoom } from './paper-mode';
import './more.css';
import './more-density.css';
import './agent-flow-room.css';
import './support-room.css';
export function MoreRoutes({ path }: { path: string }) {
  const { languageFor } = copy.useCopy();
  return (
    <div lang={languageFor('moreroutes.more')} className="more-density">
      <MoreRooms path={path} />
    </div>
  );
}
function MoreRooms({ path }: { path: string }) {
  const { userId } = useSession();
  const desktop = useProduct() === 'desktop';
  const url = new URL(path, location.origin),
    p = url.pathname;
  const paper = url.searchParams.get('simulated') === 'true';
  const room = roomAt(p, url, paper, Boolean(userId), desktop);
  if (room) return <Fragment key={userId ?? 'anonymous'}>{room}</Fragment>;
  return (
    <div className="more-feature">
      <Page key={userId ?? 'anonymous'} eyebrow={copyText('moreroutes.more')} title={copyText('moreroutes.more')}>
        <Panel title={copyText('moreroutes.more.destination.unavailable')}>
          <EmptyState title={copyText('moreroutes.this.destination.has.no.customer.route')}>
            <Text k="moreroutes.use.a.published.more.room.to.continue" />
          </EmptyState>
          <a className="lt-link" href="/more">
            <Text k="moreroutes.open.more" />
          </a>
        </Panel>
      </Page>
    </div>
  );
}

function roomAt(p: string, url: URL, paper: boolean, signedIn: boolean, desktop: boolean): ReactNode {
  if (p.startsWith('/academy/'))
    return (
      <AcademyReaderRoom
        key={`${p}:${url.search}`}
        slug={decoded(p.split('/')[2] ?? '')}
        initialPath={url.searchParams.get('path') ?? undefined}
        signedIn={signedIn}
      />
    );
  if (p === '/agents') return <AgentsRoom />;
  if (p === '/agents/connect')
    return (
      <div className="agent-flow-room">
        <AgentConnect />
      </div>
    );
  if (p === '/agents/new')
    return desktop ? (
      <NewAgent />
    ) : (
      <div className="agent-flow-room">
        <NewAgent />
      </div>
    );
  const agentId = ownAgentId(p);
  if (agentId) return <OwnAgentRoom key={agentId} id={agentId} />;
  if (p === '/support' || p.startsWith('/support/')) return <Support path={p + url.search} />;
  const mining = miningRoom(p, paper);
  if (!mining) return undefined;
  const live = new URL(url);
  live.searchParams.delete('simulated');
  return (
    <PaperRoom paper={paper} liveHref={live.pathname + live.search + live.hash}>
      {mining}
    </PaperRoom>
  );
}

function miningRoom(p: string, paper: boolean): ReactNode {
  if (p === '/mining') return <MiningRoom paper={paper} />;
  if (p === '/mining/workers') return <MiningWorkersRoom paper={paper} />;
  if (p === '/mining/rewards') return <MiningRewardsRoom paper={paper} />;
  if (p === '/mining/status') return <MiningStatusRoom paper={paper} />;
  return undefined;
}

function decoded(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}
