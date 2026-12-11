// volt-room: /wallet/groups/:groupId
import { RecordListTemplate } from '@intafaced/ui/lit/templates';
import { WalletGroupPanel } from './WalletGroupPanel';
import { useWalletFrame } from './wallet-frame';

export function WalletGroupRoom({ groupId }: { groupId: string }) {
  const frame = useWalletFrame('addressBook');
  return (
    <div lang={frame.lang} data-route="wallet">
      <RecordListTemplate
        title={frame.title}
        description={frame.description}
        state={{ kind: 'ready' }}
        filters={frame.sections}
        summary={frame.banner}
        list={<WalletGroupPanel groupId={groupId} />}
      />
    </div>
  );
}
