import { useMemo, useState, type ReactNode } from 'react';
import { Pane, PaneRow, Skel, useAppProduct } from '@intafaced/ui/app';
import { FlowTemplate } from '@intafaced/ui/lit/templates';
import { marketName, num } from '../../../data';
import { usePreferences } from '../../../shared/preferences';
import { useResource } from '../../../shared/resource';
import { useApi } from '../../session';
import { createProtocolApi } from '../api';
import { protocolCopy } from '../copy';
import { isRegionBlocked, RegionContext } from '../region';
import { WALLET_SECTIONS } from '../routes';
import { networkLabel } from '../blockers';
import { ConnectPanel } from './ConnectPanel';
import { walletCopy } from './copy';
import { FlowDesk } from './FlowDesk';
import { APP_CHAIN_ID } from './eip1193';
import { SendPanel } from './SendPanel';
import { isOffered, useHoldings, useSendTokens, type Holding, type SendTokenList } from './send-tokens';
import { sameAddress } from './transfer';
import { useWallet, WalletProvider } from './WalletProvider';
import { useWalletFrame } from './wallet-frame';
import { NO_FIGURE } from '../../../shared/money';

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

const HIDDEN = '••••';

const CHECKS = [
  ['send_checkReview', 'send_checkReviewHow'],
  ['send_checkAddress', 'send_checkAddressHow'],
  ['send_checkContract', 'send_checkContractHow'],
  ['send_checkNetwork', 'send_checkNetworkHow'],
  ['send_checkFee', 'send_checkFeeHow'],
  ['send_checkFinal', 'send_checkFinalHow'],
] as const;

function SendDeskTokens({ list }: { list: SendTokenList }) {
  const { language, hideBalances } = usePreferences();
  const { t } = walletCopy.forLocale(language);
  const wallet = useWallet();
  const owner = wallet.status === 'connected' && wallet.address !== null ? wallet.address : null;
  const holdings = useHoldings(owner ?? '', list.tokens);
  const rows = list.tokens.filter((token) => owner === null || isOffered(token, holdings.held(token), null));
  const heldText = (held: Holding, symbol: string) => {
    if (owner === null) return NO_FIGURE;
    if (hideBalances) return HIDDEN;
    if (held === undefined) return t('send_heldReading');
    if (held === null) return t('send_heldUnread');
    return `${num.coin(held)} ${symbol}`;
  };
  return (
    <Pane title={t('send_tokensTitle')} count={rows.length} flush testId="send-desk-tokens">
      {list.state === 'reading' && rows.length === 0 ? (
        <div className="wl-pad">
          <Skel rows={3} label={t('send_listReading')} />
        </div>
      ) : rows.length === 0 ? (
        <p className="wl-note wl-pad">{t('send_listNone')}</p>
      ) : (
        <table className="wl-table">
          <thead>
            <tr>
              <th scope="col">{t('send_colToken')}</th>
              <th scope="col">{t('desk_colNetwork')}</th>
              <th scope="col" data-end="">
                {t('send_colHeld')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((token) => (
              <tr key={token.id} data-send-token={token.id}>
                <th scope="row">
                  <span className="wl-asset">
                    <b>{marketName(token.symbol)}</b>
                    {token.name === token.symbol ? null : <small>{token.name}</small>}
                  </span>
                </th>
                <td>{networkLabel(token.chainId).name}</td>
                <td data-end="">
                  <span className="app-num">{heldText(holdings.held(token), token.symbol)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {owner === null ? <p className="wl-note wl-pad">{t('send_noWallet')}</p> : null}
      {list.state === 'partly' ? <p className="wl-note wl-pad">{t('send_listPartly')}</p> : null}
    </Pane>
  );
}

function SendDeskChecks() {
  const { language } = usePreferences();
  const { t } = walletCopy.forLocale(language);
  return (
    <Pane title={t('send_checksTitle')} flush fill testId="send-desk-checks">
      <table className="wl-table wl-table--side wl-table--checks">
        <thead>
          <tr>
            <th scope="col">{t('send_colCheck')}</th>
            <th scope="col">{t('send_colHow')}</th>
          </tr>
        </thead>
        <tbody>
          {CHECKS.map(([check, how]) => (
            <tr key={check}>
              <th scope="row">{t(check)}</th>
              <td>{t(how)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Pane>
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
  const desktop = useAppProduct() === 'desktop';
  const sendPanel = <SendPanel to={query.get('to') ?? ''} asked={asked !== null} list={list} chosen={chosen} onPick={setPicked} />;
  if (desktop)
    return (
      <SendRegionNotice>
        <WalletProvider scope={WALLET_SECTIONS.send} chainId={chainId}>
          <div className="wl-flow" lang={frame.lang} data-route="wallet">
            <FlowDesk
              title={frame.title}
              section={frame.deskSections}
              state={{ kind: 'ready' }}
              sideLabel={frame.title}
              side={
                <Pane testId="send-desk-wallet">
                  <ConnectPanel chainId={chainId} />
                </Pane>
              }
              testId="send-desk"
            >
              <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)" fill>
                <Pane testId="send-desk-form">{sendPanel}</Pane>
                <div className="ws-stack">
                  <SendDeskTokens list={list} />
                  <SendDeskChecks />
                </div>
              </PaneRow>
            </FlowDesk>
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
