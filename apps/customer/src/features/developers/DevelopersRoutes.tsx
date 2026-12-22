import { useAppProduct } from '@intafaced/ui/app';
import { developersRoute } from './developers-model';
import { AppsRoom } from './apps/AppsRoom';
import { DeskRoutes } from './desk/DeskRoutes';
import { DevelopersHome, developersPart } from './DevelopersHome';
import { SandboxRoutes } from './sandbox/SandboxRoutes';
import { SectionPage, UnknownSection } from './SectionRoom';

export function DevelopersRoutes({ path, search = '' }: { path: string; search?: string }) {
  const product = useAppProduct();
  if (/^\/developers\/sandbox(\/|$)/.test(path.split(/[?#]/)[0]!)) return <SandboxRoutes path={path} />;
  const route = developersRoute(path);
  if (route.kind === 'apps') return <AppsRoom />;
  if (product === 'desktop') return <DeskRoutes path={path} search={search} />;
  if (route.kind === 'changelog') return <DevelopersHome at="changelog" />;
  if (route.kind === 'upcoming') return <DevelopersHome at="upcoming" />;
  if (route.kind === 'errors-auth') return <DevelopersHome at="errors-auth" />;
  if (route.kind === 'section') return <SectionPage id={route.id} />;
  if (route.kind === 'unknown' && path.split(/[?#]/)[0]!.replace(/\/+$/, '') !== '/developers') return <UnknownSection />;
  return <DevelopersHome at={developersPart(search)} />;
}
