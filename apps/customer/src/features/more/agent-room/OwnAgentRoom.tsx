// volt-room: /agents/:agentId
import { CatalogueTemplate } from '@intafaced/ui/lit/templates';
import { OwnAgentPage, useOwnAgentTitle } from './own-agent';

export function OwnAgentRoom({ id }: { id: string }) {
  const title = useOwnAgentTitle(id);
  return <CatalogueTemplate title={title} state={{ kind: 'ready' }} items={null} item={<OwnAgentPage key={id} id={id} />} />;
}
