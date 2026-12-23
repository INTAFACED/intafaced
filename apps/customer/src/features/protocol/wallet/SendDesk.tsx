import { useState, type ReactNode } from 'react';
import { Icon, Key, Pairs, Pane, PaneRow, Skel, TextField } from '@intafaced/ui/app';
import { marketName, num } from '../../../data';
import { NO_FIGURE } from '../../../shared/money';
import { usePreferences } from '../../../shared/preferences';
import { networkLabel } from '../blockers';
import { shortAddress } from '../tokens/format';
import { walletCopy } from './copy';
import { FlowDesk } from './FlowDesk';
import { tellApart, useHoldings, type Holding, type SendToken, type SendTokenList } from './send-tokens';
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
  const rows = tellApart(
    list.tokens.filter((token) => holdings.offers(token, null)),
    t,
  );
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
              <th scope="col" data-wrap="">
                {t('desk_colNetwork')}
              </th>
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
                    {token.name === token.symbol ? null : <small>{token.which ?? token.name}</small>}
                  </span>
                </th>
                <td data-wrap="">{networkLabel(token.chainId).name}</td>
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

function SendDeskWallet({ chosen, connect }: { chosen: SendToken | null; connect: ReactNode }) {
  const { language } = usePreferences();
  const { t } = walletCopy.forLocale(language);
  const wallet = useWallet();
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const address = wallet.status === 'connected' && wallet.connected ? wallet.address : null;
  if (address === null || !wallet.connected) return <Pane testId="send-desk-wallet">{connect}</Pane>;
  const copy = () => {
    if (!navigator.clipboard) return setCopied('failed');
    navigator.clipboard.writeText(address).then(
      () => setCopied('copied'),
      () => setCopied('failed'),
    );
  };
  const on = wallet.chainId === null ? t('send_networkUnread') : networkLabel(wallet.chainId).name;
  const switching = chosen !== null && wallet.guard !== null && !wallet.guard.ok;
  const target = chosen === null ? null : networkLabel(chosen.chainId).name;
  return (
    <Pane title={t('walletName')} testId="send-desk-wallet">
      <Pairs
        label={t('walletName')}
        items={[
          { key: 'name', label: t('walletName'), value: wallet.connected.info.name },
          {
            key: 'address',
            label: t('connectedAs'),
            value: (
              <span className="wl-sendaddr" data-wallet-address={address}>
                <span className="app-mono" translate="no">
                  {shortAddress(address)}
                </span>
                <Key variant="grey" aria-label={copied === 'copied' ? undefined : t('receiveCopy')} onClick={copy}>
                  <Icon name="copy" small />
                  {copied === 'copied' ? t('homeCopied') : t('receiveCopyShort')}
                </Key>
              </span>
            ),
          },
          { key: 'on', label: t('send_networkNow'), value: on },
          {
            key: 'for',
            label: t('send_networkFor'),
            value: (
              <span data-wallet-network={switching ? 'chain_mismatch' : 'ok'}>
                {target === null || chosen === null
                  ? t('send_networkAfterPick')
                  : switching
                    ? t('send_networkSwitch', { name: target, symbol: chosen.symbol })
                    : t('send_networkReady', { name: target })}
              </span>
            ),
          },
        ]}
      />
      {copied === 'failed' && (
        <p className="wl-warn" role="alert">
          {t('receiveCopyFailed')}
        </p>
      )}
      <div className="wl-sendkeys">
        {switching ? (
          <Key variant="grey" onClick={() => void wallet.switchNetwork()}>
            {t('switchNetwork')}
          </Key>
        ) : null}
        <Key variant="grey" onClick={wallet.disconnect}>
          {t('disconnect')}
        </Key>
      </div>
      <TextField
        label={t('idleLabel')}
        hint={t('idleHint')}
        inputMode="numeric"
        value={wallet.idleMinutes === null ? '' : String(wallet.idleMinutes)}
        onChange={(event) => {
          const text = event.target.value.trim();
          wallet.setIdleMinutes(/^[1-9]\d{0,4}$/.test(text) ? Number(text) : null);
        }}
      />
    </Pane>
  );
}

export function SendDesk({
  title,
  section,
  list,
  form,
  chosen,
  connect,
}: {
  title: string;
  section: ReactNode;
  list: SendTokenList;
  form: ReactNode;
  chosen: SendToken | null;
  connect: ReactNode;
}) {
  return (
    <FlowDesk
      title={title}
      section={section}
      sideLabel={title}
      side={<SendDeskWallet chosen={chosen} connect={connect} />}
      testId="send-desk"
    >
      <PaneRow cols="minmax(0, 1fr) minmax(0, 1fr)">
        <Pane testId="send-desk-form">{form}</Pane>
        <SendDeskTokens list={list} />
      </PaneRow>
      <SendDeskChecks />
    </FlowDesk>
  );
}
