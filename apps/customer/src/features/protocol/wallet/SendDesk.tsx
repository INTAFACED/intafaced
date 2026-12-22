import type { ReactNode } from 'react';
import { Pane, PaneRow, Skel } from '@intafaced/ui/app';
import { marketName, num } from '../../../data';
import { NO_FIGURE } from '../../../shared/money';
import { usePreferences } from '../../../shared/preferences';
import { networkLabel } from '../blockers';
import { walletCopy } from './copy';
import { FlowDesk } from './FlowDesk';
import { isOffered, useHoldings, type Holding, type SendTokenList } from './send-tokens';
import { useWallet } from './WalletProvider';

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

export function SendDesk({
  title,
  section,
  list,
  form,
  wallet,
}: {
  title: string;
  section: ReactNode;
  list: SendTokenList;
  form: ReactNode;
  wallet: ReactNode;
}) {
  return (
    <FlowDesk title={title} section={section} sideLabel={title} side={<Pane testId="send-desk-wallet">{wallet}</Pane>} testId="send-desk">
      <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)" fill>
        <Pane testId="send-desk-form">{form}</Pane>
        <div className="ws-stack">
          <SendDeskTokens list={list} />
          <SendDeskChecks />
        </div>
      </PaneRow>
    </FlowDesk>
  );
}
