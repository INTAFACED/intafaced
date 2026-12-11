// volt-room: /protocol/contracts
import { RecordListTemplate } from '@intafaced/ui/lit/templates';
import { ContractsPanel } from '../NetworkPanels';
import { AssetLinkReview, VenueReadDocs } from '../venue/AssetLink';
import { Banner, useProtocolTab } from '../volt/frame';

export function ContractsRoom() {
  const tab = useProtocolTab('protocol', 'contracts');
  const { t, chain, api } = tab.room;
  return (
    <div lang={tab.lang}>
      <RecordListTemplate
        title={tab.title}
        description={tab.description}
        state={{ kind: 'ready' }}
        filters={tab.sections}
        summary={<Banner />}
        list={
          <>
            <ContractsPanel chain={chain} t={t} />
            <AssetLinkReview api={api} t={t} />
            <VenueReadDocs api={api} t={t} />
            {tab.actions}
          </>
        }
      />
    </div>
  );
}
