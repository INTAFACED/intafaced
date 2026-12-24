import { Suspense, useMemo, useState, type ReactNode } from 'react';
import { Col, ErrLine, Grid, PageHead, Panel, Skel, useAppProduct } from '@intafaced/ui/app';
import { AppScope } from '../../../shared/app-system';
import { lazyPart, STAY_ON_PAGE } from '../../../shared/lazy-room';
import { useWhenSet } from '../../../shared/outside';
import { usePreferences } from '../../../shared/preferences';
import { useResource } from '../../../shared/resource';
import { clockTime } from '../../../shared/time';
import { FreezeSheet } from '../../account';
import type { MoveStart } from '../../money/move/MoveMoneySheet';
import { useApi } from '../../session';
import { useOwnMadeWalletConnectedOnEveryDevice, useVenueMode, type VenueUp } from '../../trade';
import { createProtocolApi } from '../api';
import { networkLabel } from '../blockers';
import { protocolCopy } from '../copy';
import { EMBEDDED_WALLET_RDNS } from '../embedded-wallet/embedded-provider';
import { useEmbeddedWallet } from '../embedded-wallet/use-embedded-wallet';
import { useWalletBackup } from '../embedded-wallet/use-wallet-backup';
import { isRegionBlocked, RegionContext } from '../region';
import { WALLET_SECTIONS } from '../routes';
import { walletCopy } from './copy';
import { APP_CHAIN_ID } from './eip1193';
import type { WalletAddress } from './use-wallet-address';
import { isZero, useSpendingCard, useTraded, useWalletHeld, useWalletMoves } from './wallet-home-data';
import {
  BeforeWallet,
  ConnectedPanel,
  HowKept,
  InYourWallet,
  OnItsWay,
  ProtectionPanel,
  ReceivePanel,
  RecentPanel,
  SpendingPanel,
  WalletCard,
  WalletPreview,
  type HomeSheet,
} from './wallet-home-parts';
import { BackupSheet, ConnectSheet, WalletSheet } from './wallet-home-sheets';
import { DESK_MOVES, WalletDesk, WalletDeskBefore, WalletDeskWaiting } from './WalletDesk';
import { useWallet, WalletProvider } from './WalletProvider';

const MoveMoneySheet = lazyPart(() => import('../../money/move/MoveMoneySheet').then((m) => ({ default: m.MoveMoneySheet })), STAY_ON_PAGE);

export function WalletHomeRoom() {
  const venue = useVenueMode();
  const up = venue.mode === 'on' && venue.status.available ? venue.status : null;
  const chainId = up?.chainId ?? APP_CHAIN_ID;
  return (
    <AppScope>
      <RegionNotice>
        {venue.mode === 'checking' && !venue.retrying ? (
          <Waiting />
        ) : (
          <WalletProvider key={chainId} chainId={chainId} scope={WALLET_SECTIONS.overview}>
            <Home venue={up} chainId={chainId} />
          </WalletProvider>
        )}
      </RegionNotice>
    </AppScope>
  );
}

function RegionNotice({ children }: { children: ReactNode }) {
  const { t } = protocolCopy.useCopy();
  const transport = useApi();
  const api = useMemo(() => createProtocolApi(transport), [transport]);
  const chain = useResource((signal) => api.chainStatus(signal), 'wallet-home:region').resource;
  const code = chain.status === 'failed' && isRegionBlocked(chain.failure.code) ? chain.failure.code : null;
  return (
    <RegionContext.Provider value={code !== null}>
      {code !== null && (
        <div data-notice="region" data-code={code}>
          <ErrLine>{t('regionBlocked')}</ErrLine>
        </div>
      )}
      {children}
    </RegionContext.Provider>
  );
}

function Head({ read }: { read?: string }) {
  const { t } = walletCopy.useCopy();
  return <PageHead title={t('homeTitle')} phoneTitle={t('title')} words={t('homeLine')} aside={read} />;
}

function Waiting() {
  const { t } = walletCopy.useCopy();
  const desktop = useAppProduct() === 'desktop';
  if (desktop)
    return (
      <div data-route="wallet" data-wallet="restoring">
        <WalletDeskWaiting t={t} />
      </div>
    );
  return (
    <div data-route="wallet" data-wallet="restoring">
      <Grid>
        <Head />
        {([4, 8] as const).map((span) => (
          <Col key={span} span={span}>
            <Panel label={t('restoring')}>
              <Skel rows={3} label={t('restoring')} />
            </Panel>
          </Col>
        ))}
      </Grid>
    </div>
  );
}

function Home({ venue, chainId }: { venue: VenueUp | null; chainId: number }) {
  const { t } = walletCopy.useCopy();
  const wallet = useWallet();
  const own = useEmbeddedWallet();
  const desktop = useAppProduct() === 'desktop';
  const [sheet, setSheet] = useState<HomeSheet>(null);
  const [moving, setMoving] = useState<MoveStart | null>(null);
  useOwnMadeWalletConnectedOnEveryDevice();
  const connected = wallet.status === 'connected' && wallet.address ? wallet.address : null;
  useWhenSet(connected, () => setSheet((now) => (now === 'connect' ? null : now)));
  const made = own.wallet?.address.toLowerCase() ?? null;
  const isMade = connected !== null && (connected.toLowerCase() === made || wallet.connected?.info.rdns === EMBEDDED_WALLET_RDNS);
  const view: WalletAddress = connected
    ? { address: connected, source: isMade ? 'made' : 'browser', readable: wallet.guard?.ok !== false }
    : made
      ? { address: made, source: 'made', readable: true }
      : { address: null, source: null, readable: false };
  if (wallet.status === 'restoring' || (!view.address && own.status.resource.status === 'loading')) return <Waiting />;
  const close = () => setSheet(null);
  const trouble = own.refusal && sheet !== 'backup' ? own.refusal.body : null;
  const unread = !view.address && own.status.resource.status === 'failed' ? t('madeUnread') : null;
  return (
    <div className="app-wallet" data-route="wallet" data-wallet-source={view.source ?? 'none'}>
      {view.address ? (
        <WithWallet
          key={view.address}
          address={view.address}
          view={view}
          own={own}
          venue={venue}
          chainId={chainId}
          sheet={sheet}
          setSheet={setSheet}
          onMove={setMoving}
        />
      ) : desktop ? (
        <WalletDeskBefore own={own} trouble={trouble ?? unread} onConnect={() => setSheet('connect')} t={t} />
      ) : (
        <Grid>
          <Head />
          {(trouble ?? unread) && (
            <Col span={12}>
              <Panel label={t('passkeyTitle')}>
                <ErrLine>{trouble ?? unread}</ErrLine>
              </Panel>
            </Col>
          )}
          <Col span={12}>
            <BeforeWallet own={own} onConnect={() => setSheet('connect')} t={t} />
          </Col>
          <Col span={8}>
            <WalletPreview t={t} />
          </Col>
          <Col span={4}>
            <HowKept t={t} />
          </Col>
        </Grid>
      )}
      {sheet === 'connect' && <ConnectSheet wallet={wallet} chainId={chainId} rooms={!view.address} onClose={close} t={t} />}
      {sheet === 'wallet' && <WalletSheet chainId={chainId} onClose={close} t={t} />}
      {sheet === 'freeze' && <FreezeSheet onClose={close} />}
      {moving && (
        <Suspense fallback={null}>
          <MoveMoneySheet start={moving} onClose={() => setMoving(null)} />
        </Suspense>
      )}
    </div>
  );
}

function WithWallet({
  address,
  view,
  own,
  venue,
  chainId,
  sheet,
  setSheet,
  onMove,
}: {
  address: string;
  view: WalletAddress;
  own: ReturnType<typeof useEmbeddedWallet>;
  venue: VenueUp | null;
  chainId: number;
  sheet: HomeSheet;
  setSheet: (sheet: HomeSheet) => void;
  onMove: (start: MoveStart) => void;
}) {
  const { t } = walletCopy.useCopy();
  const { timeZone } = usePreferences();
  const desktop = useAppProduct() === 'desktop';
  const wallet = useWallet();
  const { held, receives, reload, partner, spendingUsd, trading } = useWalletHeld(address, chainId, venue);
  const traded = useTraded(address, venue !== null);
  const moves = useWalletMoves(address, chainId, venue !== null, desktop ? DESK_MOVES : undefined);
  const card = useSpendingCard(partner.state === 'read');
  const backing = useWalletBackup(own);
  const kept = own.status.resource.status === 'ready' && own.status.resource.data.backedUpAt !== undefined;
  const backup = view.source !== 'made' ? null : backing.backedUp || kept ? 'done' : traded === null ? null : traded ? 'due' : 'later';
  const holdsNothing =
    held.state === 'read' && held.unread.length === 0 && [held.coin, held.gas, ...held.others].every((row) => isZero(row.amount));
  const fresh = holdsNothing && traded === false;
  const arriving = moves.state === 'read' && (moves.depositing !== null || moves.withdrawing !== null);
  if (desktop)
    return (
      <>
        <WalletDesk
          wallet={wallet}
          view={view}
          own={own}
          venue={venue}
          chainId={chainId}
          network={networkLabel(chainId).name}
          held={held}
          receives={receives}
          trading={trading}
          partner={partner}
          spendingUsd={spendingUsd}
          card={card}
          moves={moves}
          backup={backup}
          fresh={fresh}
          onRetry={reload}
          onSheet={setSheet}
          onMove={onMove}
          t={t}
        />
        {sheet === 'backup' && <BackupSheet own={own} backup={backing} onClose={() => setSheet(null)} t={t} />}
      </>
    );
  const holdings = (
    <Col span={8}>
      <InYourWallet
        wallet={wallet}
        view={view}
        held={held}
        fresh={fresh}
        venueOn={venue !== null}
        spending={partner.state === 'read'}
        onRetry={reload}
        onMove={onMove}
        network={networkLabel(chainId).name}
        t={t}
      />
    </Col>
  );
  return (
    <Grid>
      <Head read={held.state === 'read' ? t('homeRead', { time: clockTime(Date.parse(held.asOf), timeZone) }) : undefined} />
      <Col span={4}>
        <WalletCard view={view} held={held} backup={backup} onOpen={() => setSheet('wallet')} t={t} />
      </Col>
      {arriving && (
        <Col span={8}>
          <OnItsWay moves={moves} t={t} />
        </Col>
      )}
      {holdings}
      <Col span={4}>
        <ReceivePanel address={address} chainId={chainId} receives={receives} t={t} />
      </Col>
      <Col span={4}>
        <ProtectionPanel
          view={view}
          provider={own.provider?.displayName}
          backup={backup}
          onBackup={() => setSheet('backup')}
          onFreeze={() => setSheet('freeze')}
          t={t}
        />
      </Col>
      <Col span={4}>
        <SpendingPanel partner={partner} valueUsd={spendingUsd} card={card} onMove={venue ? onMove : null} t={t} />
      </Col>
      <Col span={8}>
        <ConnectedPanel wallet={wallet} view={view} venue={venue} onConnect={() => setSheet('connect')} t={t} />
      </Col>
      {moves.state === 'read' && moves.lines.length === 0 && moves.unread.length + moves.covered.length === 0 ? null : (
        <Col span={4}>
          <RecentPanel moves={moves} t={t} />
        </Col>
      )}
      {sheet === 'backup' && <BackupSheet own={own} backup={backing} onClose={() => setSheet(null)} t={t} />}
    </Grid>
  );
}
