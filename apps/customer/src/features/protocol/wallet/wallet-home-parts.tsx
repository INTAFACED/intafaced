import { useMemo, useState, type ReactNode } from 'react';
import { BLOCKER_REFUSAL } from '@intafaced/contracts/protocol-blockers';
import {
  ChipGroup,
  Door,
  TextField,
  Key,
  Lines,
  MetalCard,
  Note,
  Panel,
  PanelKeys,
  PanelLink,
  PFoot,
  PLine,
  QrBox,
  Row,
  Rows,
  Skel,
  Tag,
  Tags,
} from '@intafaced/ui/app';
import { encodeQr } from '@intafaced/ui/lit/templates';
import { navigate } from '../../../app/location';
import { serviceOffCopy } from '../../../shared/service-off';
import { blockersFor, networkLabel, type ProtocolSnapshot } from '../blockers';
import type { protocolCopy } from '../copy';
import { embeddedWalletCopy } from '../embedded-wallet/embedded-wallet-copy';
import { WALLET_SECTIONS, type WalletSection, walletSections } from '../routes';
import type { walletCopy } from './copy';
import { APP_CHAIN_ID, shortAddress } from './eip1193';
import type { usePortfolio } from './PortfolioPanel';
import { receivePayload } from './transfer';
import { useWallet } from './WalletProvider';

type WalletT = ReturnType<typeof walletCopy.forLocale>['t'];
type ProtocolT = ReturnType<typeof protocolCopy.forLocale>['t'];
type Wallet = ReturnType<typeof useWallet>;

const SECTIONS = walletSections();
const has = (id: WalletSection) => SECTIONS.includes(id);

/** The wallet's sections, as chips: each opens its own page. */
export function WalletSections({ t }: { t: WalletT }) {
  return (
    <ChipGroup
      scroll
      label={t('sections')}
      options={SECTIONS.map((id) => ({ id, label: t(`section_${id}`) }))}
      chosen="overview"
      onChoose={(next) => navigate(WALLET_SECTIONS[next])}
    />
  );
}

/** No wallet connected: get your own, or connect the one in this browser. */
export function WalletChoice({ wallet, t }: { wallet: Wallet; t: WalletT }) {
  const { t: te } = embeddedWalletCopy.useCopy();
  return (
    <div className="app-walletchoice">
      <Panel label={t('connectTitle')}>
        <Note
          center
          disc="money"
          name={te('walletTitle')}
          sub={te('cardBody')}
          keys={
            <>
              <Tags>
                <Tag>{te('cardNoSeed')}</Tag>
              </Tags>
              <Key variant="lime" href={WALLET_SECTIONS.embedded}>
                {t('embeddedOpen')}
              </Key>
              {wallet.wallets.length === 0 ? (
                <p className="app-pline">{t('connectNone')}</p>
              ) : (
                <PanelKeys>
                  {wallet.wallets.map((entry) => (
                    <Key
                      key={entry.info.uuid}
                      variant="line"
                      disabled={wallet.status === 'connecting'}
                      onClick={() => void wallet.connect(entry)}
                    >
                      {t('connectButton', { name: entry.info.name })}
                    </Key>
                  ))}
                </PanelKeys>
              )}
            </>
          }
        />
        <RemoteNote t={t} />
        {wallet.problem && (
          <p className="app-pline" role="status" data-wallet-problem>
            {wallet.problem}
          </p>
        )}
      </Panel>
    </div>
  );
}

const relayProjectId: string = ((import.meta.env.VITE_WALLET_RELAY_PROJECT_ID as string | undefined) ?? '').trim();

function RemoteNote({ t }: { t: WalletT }) {
  return (
    <div data-code="owner.decision" role="note">
      <PLine ruled>
        <b>{t('remoteTitle')}.</b> {relayProjectId ? t('remoteNotBuilt') : t('remoteBlocked')}
      </PLine>
    </div>
  );
}

/** The connected wallet as a metal card: its portfolio total, read from the chain. */
export function WalletCard({ wallet, portfolio, t }: { wallet: Wallet; portfolio: ReturnType<typeof usePortfolio>; t: WalletT }) {
  const name = wallet.connected?.info.name ?? t('walletName');
  const address = wallet.address ?? '';
  const network = networkLabel(APP_CHAIN_ID);
  if (wallet.guard && !wallet.guard.ok)
    return (
      <Panel title={name}>
        <Note name={t('networkWrong', { name: network.name })} />
      </Panel>
    );
  if (!portfolio.data)
    return (
      <Panel title={name}>
        <Skel rows={1} label={name} />
      </Panel>
    );
  return (
    <div className="app-walletcard">
      <MetalCard
        label={name}
        corner={<span className="app-metal__addr app-mono">{shortAddress(address)}</span>}
        value={portfolio.data.totalUsd}
        currency="USD"
        foot={<span>{network.name}</span>}
      />
    </div>
  );
}

/** Receive: the connected address, its code to scan, and the network it lives on. */
export function ReceivePanel({ address, t }: { address: string; t: WalletT }) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const network = networkLabel(APP_CHAIN_ID).name;
  const copy = () => {
    if (!navigator.clipboard) return setCopied('failed');
    navigator.clipboard.writeText(address).then(
      () => setCopied('copied'),
      () => setCopied('failed'),
    );
  };
  const key = (
    <Key variant="line" onClick={copy}>
      {t('receiveCopy')}
    </Key>
  );
  return (
    <Panel title={t('receiveTitle')} label={t('receiveTitle')} action={<Tag test>{network}</Tag>}>
      <AddressCode value={receivePayload(address)} label={t('receiveCode')} failed={t('qrFailed')}>
        {(code) => <QrBox code={code} address={address} label={t('receiveAddress')} keys={key} />}
      </AddressCode>
      {copied !== 'idle' && (
        <p className="app-pline" role="status">
          {copied === 'copied' ? t('receiveCopied') : t('receiveCopyFailed')}
        </p>
      )}
      <p className="app-pline" role="note">
        {t('receiveWarning', { network })}
      </p>
    </Panel>
  );
}

/** The code to scan, drawn as the modules of a QR code; one that cannot be drawn says so. */
function AddressCode({
  value,
  label,
  failed,
  children,
}: {
  value: string;
  label: string;
  failed: string;
  children: (code: ReactNode) => ReactNode;
}) {
  const modules = useMemo(() => {
    try {
      return encodeQr(value, 'M');
    } catch {
      return null;
    }
  }, [value]);
  if (!modules) return <Note name={failed} />;
  const size = modules.length;
  return children(
    <svg viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label={label} data-value={value}>
      {modules.flatMap((row, y) => row.map((on, x) => (on ? <rect key={`${x}-${y}`} x={x} y={y} width={1} height={1} /> : null)))}
    </svg>,
  );
}

/** Protection: the wallet's safety pages and the account's own freeze, in Security. */
export function ProtectionPanel({ t }: { t: WalletT }) {
  const rows = (['safety', 'approvals', 'sessionKeys'] as const).filter(has);
  return (
    <Panel title={t('protectionTitle')} action={<PanelLink href="/uc/safe">{t('securityLink')}</PanelLink>}>
      <Rows label={t('protectionTitle')}>
        {rows.map((id) => (
          <li key={id}>
            <Row size="one" name={t(`section_${id}`)} href={WALLET_SECTIONS[id]} chevron />
          </li>
        ))}
        <li>
          <Row name={t('freezeAccount')} sub={t('freezeAccountNote')} href="/uc/safe" chevron />
        </li>
      </Rows>
    </Panel>
  );
}

/** Keys and trading: what this wallet can and cannot do here, each with what blocks it. */
export function KeysPanel({ snapshot, t, tp }: { snapshot: ProtocolSnapshot; t: WalletT; tp: ProtocolT }) {
  const found = blockersFor('smartAccount', snapshot);
  const first = found[0];
  const refusal = first ? BLOCKER_REFUSAL[first.code] : undefined;
  const reason = first ? tp(first.key, first.params) : '';
  const { t: ts } = serviceOffCopy.useCopy();
  return (
    <Panel title={t('keysTitle')}>
      <PLine>{t('keysNote')}</PLine>
      <Rows label={t('keysTitle')}>
        <li>
          <Row name={t('linkTitle')} sub={t('linkNote')} href={has('venue') ? WALLET_SECTIONS.venue : undefined} chevron={has('venue')} />
        </li>
        <li role="note" data-blocker="dex_auth">
          <Row name={t('enableTitle')} sub={t('enableBlocked')} />
        </li>
        <li data-action="smartAccount">
          <Row
            name={tp('act_smartAccount')}
            sub={
              refusal ? (
                <span role="note" data-not-connected={refusal}>
                  {ts('sentence', { action: tp('act_smartAccount'), dependency: ts(refusal) })} <span className="app-mono">{refusal}</span>
                </span>
              ) : first ? (
                <span role="note">{tp('blockedBy', { reason })}</span>
              ) : undefined
            }
          />
        </li>
      </Rows>
    </Panel>
  );
}

/** The browser wallet that is connected: its address, network, idle limit and Disconnect. */
export function ConnectionPanel({ wallet, t }: { wallet: Wallet; t: WalletT }) {
  const label = networkLabel(APP_CHAIN_ID);
  const ok = wallet.guard?.ok !== false;
  return (
    <Panel title={t('walletName')} label={t('walletName')}>
      <Lines
        lines={[
          { label: t('walletName'), value: wallet.connected?.info.name ?? '' },
          {
            label: t('connectedAs'),
            value: (
              <span className="app-mono" data-wallet-address>
                {wallet.address}
              </span>
            ),
          },
          {
            label: t('networkTitle'),
            value: (
              <span data-wallet-network={ok ? 'ok' : 'chain_mismatch'}>
                {ok ? t('networkOk', { name: label.name, note: label.note }) : t('networkWrong', { name: label.name })}
              </span>
            ),
          },
        ]}
      />
      <PanelKeys>
        {!ok && (
          <Key variant="grey" onClick={() => void wallet.switchNetwork()}>
            {t('switchNetwork')}
          </Key>
        )}
        <Key variant="line" onClick={wallet.disconnect}>
          {t('disconnect')}
        </Key>
      </PanelKeys>
      <PFoot bare>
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
      </PFoot>
    </Panel>
  );
}

/** My wallet: the person's own passkey wallet, and the venue account it trades through. */
export function OwnWalletPanel({ t }: { t: WalletT }) {
  return (
    <Panel title={t('section_embedded')}>
      <PLine>{t('embeddedNote')}</PLine>
      <PFoot>
        <Door href={WALLET_SECTIONS.embedded}>{t('embeddedOpen')}</Door>
        {has('venue') && <Door href={WALLET_SECTIONS.venue}>{t('section_venue')}</Door>}
      </PFoot>
    </Panel>
  );
}
