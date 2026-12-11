// volt-room: /wallet/session-keys
import { RecordListTemplate } from '@intafaced/ui/lit/templates';
import { SessionKeysPanel } from './SessionKeysPanel';
import { useWalletFrame } from './wallet-frame';

export function SessionKeysRoom() {
  const frame = useWalletFrame('sessionKeys');
  return (
    <div lang={frame.lang} data-route="wallet">
      <RecordListTemplate
        title={frame.title}
        description={frame.description}
        state={{ kind: 'ready' }}
        filters={frame.sections}
        summary={frame.banner}
        list={<SessionKeysPanel />}
      />
    </div>
  );
}
