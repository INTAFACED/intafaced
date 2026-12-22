import type { useResource } from '../../../shared/resource';
import { counterpartyCopy } from '../p2p-counterparty-copy';
import type { Reputation } from '../schemas';
import { p2pDepth } from '../personal/p2p-depth-copy';

export function CounterpartyName({ resource }: { resource: ReturnType<typeof useResource<Reputation>>['resource'] }) {
  const { t } = counterpartyCopy.useCopy();
  if (resource.status === 'loading') return null;
  const handle = resource.status === 'ready' ? resource.data.handle : null;
  return (
    <p className="lt-wrap" data-testid="counterparty-name">
      {handle ? (
        <span lang="zxx">{`@${handle}`}</span>
      ) : resource.status === 'ready' && resource.data.profile?.status === 'absent' ? (
        <>
          <span aria-hidden="true">—</span> <small className="lt-hint">{p2pDepth.t('traderNoHandle')}</small>
        </>
      ) : (
        t('member')
      )}
    </p>
  );
}
