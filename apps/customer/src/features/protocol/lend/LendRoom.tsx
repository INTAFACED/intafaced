// volt-room: /dex/lend
import { MonitorTemplate } from '@intafaced/ui/lit/templates';
import { TokensNav } from '../tokens/TokensRoom';
import { Banner, useProtocolTab } from '../volt/frame';
import { LendPanel } from './LendPanel';

export function LendRoom() {
  const tab = useProtocolTab('dex', 'lend');
  const { t, api } = tab.room;
  return (
    <div lang={tab.lang}>
      <MonitorTemplate
        title={tab.title}
        description={tab.description}
        state={{ kind: 'ready' }}
        mode="pro"
        figures={[]}
        actions={
          <>
            {tab.sections}
            <TokensNav />
          </>
        }
        panels={
          <>
            <Banner />
            <LendPanel api={api} t={t} />
            {tab.actions}
          </>
        }
      />
    </div>
  );
}
