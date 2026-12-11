import { developersRoute } from './developers-model';
import { ChangelogPage, UpcomingPage } from './ChangelogPages';
import { StatusPage } from './StatusPage';
import { AppsRoom } from './apps/AppsRoom';
import { DataDownloadsRoom } from './data-downloads/DataDownloadsRoom';
import { DevelopersHome, developersPart } from './DevelopersHome';
import { ErrorsAuthRoom } from './ErrorsAuthRoom';
import { SandboxRoutes } from './sandbox/SandboxRoutes';
import { SectionPage, UnknownSection } from './SectionRoom';

export function DevelopersRoutes({ path, search = '' }: { path: string; search?: string }) {
  if (/^\/developers\/sandbox(\/|$)/.test(path.split(/[?#]/)[0]!)) return <SandboxRoutes path={path} />;
  const route = developersRoute(path);
  if (route.kind === 'status') return <StatusPage />;
  if (route.kind === 'changelog') return <ChangelogPage />;
  if (route.kind === 'upcoming') return <UpcomingPage />;
  if (route.kind === 'apps') return <AppsRoom />;
  if (route.kind === 'downloads') return <DataDownloadsRoom />;
  if (route.kind === 'errors-auth') return <ErrorsAuthRoom />;
  if (route.kind === 'section') return <SectionPage id={route.id} />;
  if (route.kind === 'unknown' && path.split(/[?#]/)[0]!.replace(/\/+$/, '') !== '/developers') return <UnknownSection />;
  return <DevelopersHome at={developersPart(search)} />;
}
