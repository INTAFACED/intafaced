// volt-room: /chain
import { MonitorTemplate } from '@intafaced/ui/lit/templates';
import { ChainHome } from '../explorer/ChainHome';
import { NetworkPanel } from '../NetworkPanels';
import { Banner, useProtocolTab } from '../volt/frame';
import { ChainStatusPanel } from '../volt/status';

export function ChainRoom() {
  const tab = useProtocolTab('chain', 'status');
  const { t, chain } = tab.room;
  return (
    <div lang={tab.lang}>
      <MonitorTemplate
        title={tab.title}
        description={tab.description}
        state={{ kind: 'ready' }}
        figures={[]}
        panels={
          <>
            <Banner />
            {tab.sections}
            <ChainHome chain={chain} />
            <ChainStatusPanel chain={tab.reads.chain} t={t} />
            <NetworkPanel chain={chain} t={t} />
            {tab.actions}
          </>
        }
      />
    </div>
  );
}
