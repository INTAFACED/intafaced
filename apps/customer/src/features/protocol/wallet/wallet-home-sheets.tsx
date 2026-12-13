import { ErrLine, Icon, Key, Lines, PanelKeys, PLine, Row, Rows, Secret, Sheet, TextField, type IconName } from '@intafaced/ui/app';
import type { useEmbeddedWallet } from '../embedded-wallet/use-embedded-wallet';
import { embeddedWalletCopy } from '../embedded-wallet/embedded-wallet-copy';
import type { useWalletBackup } from '../embedded-wallet/use-wallet-backup';
import { EMBEDDED_WALLET_RDNS } from '../embedded-wallet/embedded-provider';
import { networkLabel } from '../blockers';
import { WALLET_SECTIONS, type WalletSection, walletSections } from '../routes';
import { APP_CHAIN_ID } from './eip1193';
import { PortfolioPanel, usePortfolio } from './PortfolioPanel';
import type { Wallet, WalletT } from './wallet-home-parts';
import { WalletPositions } from './WalletPositions';

const ICONS: Partial<Record<WalletSection, IconName>> = {
  activity: 'pulse',
  send: 'send',
  receive: 'receive',
  addressBook: 'people',
  sessionKeys: 'key',
  accounts: 'money',
  safety: 'shield',
  venue: 'trade',
  embedded: 'lock',
};

function WalletRooms({ t }: { t: WalletT }) {
  return (
    <nav aria-label={t('sections')}>
      <Rows label={t('sections')}>
        {walletSections()
          .filter((id) => id !== 'overview')
          .map((id) => (
            <li key={id}>
              <Row
                size="one"
                lead={<Icon name={ICONS[id] ?? 'money'} small />}
                name={t(`section_${id}`)}
                label={t(`section_${id}`)}
                href={WALLET_SECTIONS[id]}
                chevron
              />
            </li>
          ))}
      </Rows>
    </nav>
  );
}

export function WalletSheet({ chainId, onClose, t }: { chainId: number; onClose: () => void; t: WalletT }) {
  const portfolio = usePortfolio();
  return (
    <Sheet title={t('homeTitle')} onClose={onClose}>
      <div className="app-box">
        <WalletRooms t={t} />
      </div>
      {chainId === APP_CHAIN_ID ? null : <PLine>{t('portfolioNetwork', { network: networkLabel(APP_CHAIN_ID).name })}</PLine>}
      <PortfolioPanel portfolio={portfolio} positions={<WalletPositions />} />
    </Sheet>
  );
}

export function ConnectSheet({
  wallet,
  chainId,
  rooms,
  onClose,
  t,
}: {
  wallet: Wallet;
  chainId: number;
  rooms: boolean;
  onClose: () => void;
  t: WalletT;
}) {
  const connected = wallet.status === 'connected' && wallet.address && wallet.connected ? wallet : null;
  const others = wallet.wallets.filter((entry) => entry.info.uuid !== connected?.connected?.info.uuid);
  const network = networkLabel(chainId);
  const ok = wallet.guard?.ok !== false;
  return (
    <Sheet title={t('connOwn')} onClose={onClose}>
      <div className="app-connectsheet">
        {connected && (
          <div className="app-box">
            <Lines
              lines={[
                { label: t('walletName'), value: connected.connected?.info.name },
                {
                  label: t('connectedAs'),
                  value: (
                    <span className="app-mono" data-wallet-address>
                      {connected.address}
                    </span>
                  ),
                },
                {
                  label: t('networkTitle'),
                  value: (
                    <span data-wallet-network={ok ? 'ok' : 'chain_mismatch'}>
                      {ok ? t('networkOk', { name: network.name, note: network.note }) : t('networkWrong', { name: network.name })}
                    </span>
                  ),
                },
              ]}
            />
            <PanelKeys>
              {!ok && (
                <Key variant="lime" onClick={() => void wallet.switchNetwork()}>
                  {t('switchNetwork')}
                </Key>
              )}
              <Key variant="line" onClick={wallet.disconnect}>
                {t('disconnect')}
              </Key>
            </PanelKeys>
            {connected.connected?.info.rdns === EMBEDDED_WALLET_RDNS ? null : (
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
            )}
          </div>
        )}
        {wallet.wallets.length === 0 ? (
          <p className="app-label app-t2">{t('connectNone')}</p>
        ) : others.length > 0 ? (
          <PanelKeys>
            {others.map((entry) => (
              <Key
                key={entry.info.uuid}
                variant="grey"
                disabled={wallet.status === 'connecting'}
                onClick={() => void wallet.connect(entry)}
              >
                {t('connectButton', { name: entry.info.name })}
              </Key>
            ))}
          </PanelKeys>
        ) : null}
        {wallet.problem && (
          <div data-wallet-problem>
            <ErrLine>{wallet.problem}</ErrLine>
          </div>
        )}
        {rooms && (
          <div className="app-box">
            <WalletRooms t={t} />
          </div>
        )}
      </div>
    </Sheet>
  );
}

export function BackupSheet({
  own,
  backup,
  onClose,
  t,
}: {
  own: ReturnType<typeof useEmbeddedWallet>;
  backup: ReturnType<typeof useWalletBackup>;
  onClose: () => void;
  t: WalletT;
}) {
  const { t: te } = embeddedWalletCopy.useCopy();
  const { name, exported, hideExported, exportKey, addRecovery } = backup;
  const can = own.provider?.capabilities;
  const busy = own.busy || !own.client;
  return (
    <Sheet
      title={t('backupTitle')}
      onClose={() => {
        hideExported();
        onClose();
      }}
    >
      <p className="app-label app-t2">{t('backupLead')}</p>
      <div className="app-box">
        <Rows label={t('backupTitle')}>
          <li>
            <Row
              lead={<Icon name="people" small />}
              name={t('backupRecovery')}
              sub={can?.recovery ? t('backupRecoveryNote') : te('recoveryNone', { provider: name })}
              onPress={can?.recovery && !busy ? () => void addRecovery() : undefined}
              chevron={can?.recovery}
            />
          </li>
          <li>
            <Row
              lead={<Icon name="key" small />}
              name={t('backupExport')}
              sub={can?.export ? t('backupExportNote') : te('exportNone', { provider: name })}
              onPress={can?.export && !busy ? () => void exportKey() : undefined}
              chevron={can?.export}
            />
          </li>
        </Rows>
      </div>
      {own.notice && (
        <p className="app-label app-t2" role="status">
          {own.notice}
        </p>
      )}
      {own.refusal && <ErrLine>{own.refusal.body}</ErrLine>}
      {exported && (
        <section className="app-box" aria-label={te('exportTitle', { provider: name })} data-provider-export>
          <PLine>{te('exportWarning')}</PLine>
          <Secret
            value={exported}
            testId="exported-key"
            action={
              <Key variant="grey" onClick={hideExported}>
                {te('exportHide')}
              </Key>
            }
          />
        </section>
      )}
    </Sheet>
  );
}
