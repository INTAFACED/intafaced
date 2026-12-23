import { useMemo, useState, type ReactNode } from 'react';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import { useProduct } from '../../../shared/product';
import { useResource } from '../../../shared/resource';
import { useApi } from '../../session';
import { createProtocolApi } from '../api';
import { protocolCopy } from '../copy';
import { isRegionBlocked, RegionContext } from '../region';
import { WALLET_SECTIONS } from '../routes';
import { ConnectPanel } from './ConnectPanel';
import { APP_CHAIN_ID } from './eip1193';
import { SendDesk } from './SendDesk';
import { SendPanel } from './SendPanel';
import { useSendTokens } from './send-tokens';
import { sameAddress } from './transfer';
import { movableAmount } from '../../../shared/move-ask';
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
  const list = useSendTokens();
  const [picked, setPicked] = useState<string | null>(null);
  const asked = query.get('token');
  const suggested = query.get('pick');
  const byAddress = (address: string | null) => list.tokens.find((token) => sameAddress(token.address, address)) ?? null;
  const chosen = asked
    ? byAddress(asked)
    : picked === null
      ? byAddress(suggested)
      : (list.tokens.find((token) => token.id === picked) ?? null);
  const chainId = chosen?.chainId ?? APP_CHAIN_ID;
  const desktop = useProduct() === 'desktop';
  const sendPanel = (
    <SendPanel
      to={query.get('to') ?? ''}
      amount={movableAmount(query.get('amount')) ?? ''}
      asked={asked !== null}
      list={list}
      chosen={chosen}
      onPick={setPicked}
    />
  );
  if (desktop)
    return (
      <SendRegionNotice>
        <WalletProvider scope={WALLET_SECTIONS.send} chainId={chainId}>
          <div className="wl-flow" lang={frame.lang} data-route="wallet">
            <SendDesk
              title={frame.title}
              section={frame.deskSections}
              list={list}
              form={sendPanel}
              chosen={chosen}
              connect={<ConnectPanel chainId={chainId} />}
            />
          </div>
        </WalletProvider>
      </SendRegionNotice>
    );
  return (
    <SendRegionNotice>
      <WalletProvider scope={WALLET_SECTIONS.send} chainId={chainId}>
        <div className="desk-room" lang={frame.lang} data-route="wallet">
          <FlowTemplate
            title={frame.title}
            state={{ kind: 'ready' }}
            section={frame.sections}
            step={<div className="lt-stack">{sendPanel}</div>}
            summary={<ConnectPanel chainId={chainId} />}
          />
        </div>
      </WalletProvider>
    </SendRegionNotice>
  );
}
