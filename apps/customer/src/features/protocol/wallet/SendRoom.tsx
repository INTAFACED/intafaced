import { useMemo, type ReactNode } from 'react';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import { useResource } from '../../../shared/resource';
import { useApi } from '../../session';
import { createProtocolApi } from '../api';
import { protocolCopy } from '../copy';
import { isRegionBlocked, RegionContext } from '../region';
import { WALLET_SECTIONS } from '../routes';
import { ConnectPanel } from './ConnectPanel';
import { SendPanel } from './SendPanel';
import { WalletProvider } from './WalletProvider';
import { useWalletFrame } from './wallet-frame';

function SendRegionNotice({ children }: { children: ReactNode }) {
  const { t } = protocolCopy.useCopy();
  const transport = useApi();
  const api = useMemo(() => createProtocolApi(transport), [transport]);
  const chain = useResource((signal) => api.chainStatus(signal), 'wallet-send:region').resource;
  const code = chain.status === 'failed' && isRegionBlocked(chain.failure.code) ? chain.failure.code : null;
  return (
    <RegionContext.Provider value={code !== null}>
      {code !== null && (
        <p className="lt-refusal" role="alert" data-notice="region" data-code={code}>
          {t('regionBlocked')}
        </p>
      )}
      {children}
    </RegionContext.Provider>
  );
}

export function SendRoom() {
  const frame = useWalletFrame('send');
  const query = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
  return (
    <SendRegionNotice>
      <WalletProvider scope={WALLET_SECTIONS.send}>
        <div className="desk-room" lang={frame.lang} data-route="wallet">
          <FlowTemplate
            title={frame.title}
            state={{ kind: 'ready' }}
            section={frame.sections}
            step={
              <div className="lt-stack">
                <SendPanel to={query.get('to') ?? ''} token={query.get('token') ?? ''} />
              </div>
            }
            summary={<ConnectPanel />}
          />
        </div>
      </WalletProvider>
    </SendRegionNotice>
  );
}
