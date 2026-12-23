import { coinName } from '@intafaced/contracts/coin-name';
import { ArrivalCard, Fail, Key, Lines, Panel, PanelLink, StatusWord, Tag, useAppProduct, type ArrivalStage } from '@intafaced/ui/app';
import { IDENTITY_KYC_STATUS } from '@intafaced/contracts/identity-kyc-procedures';
import { useSession } from '../../session';
import { useResource } from '../../../shared/resource';
import { withdrawalLate, type VenueDeposit, type VenueListedWithdrawal } from '@intafaced/contracts/protocol-venue-account';
import { useWallet, WalletAccountLink } from '../../protocol';
import { shortAddress } from '../../protocol';
import { WalletBar } from '../../trade';
import type { Resource } from '../../../shared/resource';
import { useProduct } from '../../../shared/product';
import { isHiddenPath } from './deps';
import { whereCopy } from './where-it-sits-copy';
import { num } from '../../../data';
import { pendingWithdrawals, type WithdrawalsRead } from './standing-data';

type T = ReturnType<typeof whereCopy.useCopy>['t'];

export type DepositsRead = Resource<{ value: readonly VenueDeposit[] }>;
export type OutRead = { data: WithdrawalsRead | null; failure: unknown };

export function WhereSide({
  owner,
  deposits,
  withdrawals,
  t,
  hidden = false,
  showWallet = true,
}: {
  hidden?: boolean;
  showWallet?: boolean;
  owner: string;
  deposits: DepositsRead;
  withdrawals: OutRead;
  t: T;
}) {
  return (
    <>
      {!hidden && <MovingNow deposits={deposits} withdrawals={withdrawals} t={t} />}
      {!hidden && <WithdrawTo owner={owner} t={t} />}
      {showWallet && <OwnWallet owner={hidden ? null : owner} t={t} />}
      <Emergency t={t} />
      <YourLevel t={t} />
    </>
  );
}

function depositStep(deposit: VenueDeposit): number {
  return deposit.status === 'credited' ? 3 : 1;
}

function stagesOf(labels: readonly [string, string, string], current: number): readonly [ArrivalStage, ArrivalStage, ArrivalStage] {
  const at = (i: number): ArrivalStage => ({ label: labels[i] ?? '', state: i < current ? 'done' : i === current ? 'now' : 'next' });
  return [at(0), at(1), at(2)];
}

const aboutTime = (seconds: number, t: T): string =>
  seconds < 45
    ? t('Moving about seconds', { count: seconds })
    : t('Moving about minutes', { count: Math.max(1, Math.round(seconds / 60)) });

function outWords(w: VenueListedWithdrawal, now: number, t: T): string {
  const place = [
    ...(w.destination ? [t('Moving out to', { address: shortAddress(w.destination) })] : []),
    ...(w.arrivesOn ? [t('Moving out on', { network: w.arrivesOn.network })] : []),
  ];
  const pace = w.unanswered
    ? t('Moving out unanswered')
    : withdrawalLate(w.arrivalSeconds, w.askedAt, now)
      ? t('Moving out late')
      : w.arrivalSeconds
        ? t('Moving out usual', { time: aboutTime(w.arrivalSeconds, t) })
        : null;
  return [...place, ...(pace ? [pace] : [])].join(' · ');
}

export function MovingNow({ deposits, withdrawals, t }: { deposits: DepositsRead; withdrawals: OutRead; t: T }) {
  const desktop = useAppProduct() === 'desktop';
  const moving = deposits.status === 'ready' ? deposits.data.value.filter((d) => d.status === 'confirming') : [];
  const outgoing = pendingWithdrawals(withdrawals);
  const now = Date.now();
  const outSteps = (w: VenueListedWithdrawal) =>
    [
      t(w.unanswered ? 'Moving out asked' : 'Moving out signed'),
      t(w.leftAt ? 'Moving out left' : 'Moving out paying'),
      t('Moving out arrived'),
    ] as const;
  const recent = deposits.status === 'ready' ? deposits.data.value.filter((d) => d.status !== 'confirming').slice(0, 2) : [];
  const steps = [t('Moving signed'), t('Moving on chain'), t('Moving credited')] as const;
  return (
    <section aria-labelledby="where-moving-title" data-testid="assets-moving">
      <Panel
        title={<span id="where-moving-title">{t('Moving title')}</span>}
        action={moving.length + outgoing.length > 0 ? <StatusWord tone="waiting">{t('Moving pending')}</StatusWord> : undefined}
      >
        {deposits.status === 'loading' ? <p className="app-pline">{t('Moving reading')}</p> : null}
        {deposits.status === 'failed' ? <Fail name={t('Moving unread')} /> : null}
        {withdrawals.failure && deposits.status !== 'failed' ? <Fail name={t('Moving out unread')} /> : null}
        {deposits.status === 'ready' && withdrawals.data && !withdrawals.failure && moving.length === 0 && outgoing.length === 0 ? (
          <p className="app-pline">{t('Moving none')}</p>
        ) : null}
        {recent.length > 0 && desktop ? <h3 className="money-desk__latest">{t('Moving latest')}</h3> : null}
        {recent.length > 0 ? (
          <Lines
            lines={recent.map((d) => ({
              label: `${num.coin(d.amount)} ${coinName(d.asset)}`,
              value: d.status === 'credited' ? t('Moving done') : t('Moving not credited'),
            }))}
          />
        ) : null}
      </Panel>
      {moving.map((deposit) => (
        <div key={deposit.depositRef} data-deposit-status={deposit.status}>
          <ArrivalCard
            label={t('Moving into venue')}
            title={`${deposit.amount} ${coinName(deposit.asset)}`}
            sub={`${t('Moving confirmations')}: ${t('Moving confirmations value', { n: String(deposit.confirmations), of: String(deposit.required) })}`}
            stages={stagesOf(steps, depositStep(deposit))}
          />
        </div>
      ))}
      {outgoing.map((w) => (
        <div key={w.nonce} data-testid="assets-moving-out" data-withdrawal-status={w.status}>
          <ArrivalCard
            label={t('Moving out of venue')}
            title={`${w.amount} ${coinName(w.asset)}`}
            sub={outWords(w, now, t) || undefined}
            stages={stagesOf(outSteps(w), w.unanswered ? 0 : 1)}
          />
        </div>
      ))}
    </section>
  );
}

export function WithdrawTo({ owner, t }: { owner: string; t: T }) {
  return (
    <section aria-labelledby="where-withdraw-title" data-testid="assets-withdraw-to">
      <Panel
        title={<span id="where-withdraw-title">{t('Withdraw to title')}</span>}
        action={isHiddenPath('/uc/assets') ? undefined : <PanelLink href="/uc/assets">{t('Supported assets short')}</PanelLink>}
      >
        <div className="app-row app-row--plain" data-testid="assets-withdraw-to-wallet">
          <span className="app-row__main">
            <span className="app-row__name">{t('Withdraw to wallet')}</span>
            <span className="app-row__sub app-num" title={owner}>
              {shortAddress(owner)}
            </span>
          </span>
          <StatusWord tone="done">{t('Withdraw to ready')}</StatusWord>
        </div>
        <p className="app-pline">{t('Withdraw to note')}</p>
      </Panel>
    </section>
  );
}

export function OwnWallet({ owner, t }: { owner: string | null; t: T }) {
  const wallet = useWallet();
  const onVenueNetwork = !wallet.guard || wallet.guard.ok;
  if (wallet.status !== 'connected' || !onVenueNetwork) return <WalletBar />;
  return (
    <section aria-labelledby="where-own-wallet-title" data-testid="venue-wallet">
      <Panel
        title={<span id="where-own-wallet-title">{t('Own wallet title')}</span>}
        action={<StatusWord tone="done">{t('Own wallet connected')}</StatusWord>}
      >
        <div className="app-row app-row--plain">
          <span className="app-row__main">
            <span className="app-row__name">{wallet.connected?.info.name ?? t('Own wallet unnamed')}</span>
            {owner && (
              <>
                <span className="app-row__sub app-num">{shortAddress(owner)}</span>
                <small className="app-row__sub app-mono" data-testid="venue-wallet-address" data-address={owner}>
                  {owner}
                </small>
              </>
            )}
          </span>
        </div>
        <p className="app-pline">{t('Own wallet note')}</p>
        {owner && (
          <div className="app-pline">
            <WalletAccountLink address={owner} href={isHiddenPath('/wallet/venue') ? null : '/wallet/venue'} />
          </div>
        )}
        <div className="app-panelkeys">
          <Key variant="grey" onClick={wallet.disconnect} data-testid="assets-disconnect">
            {t('Disconnect')}
          </Key>
        </div>
        {wallet.problem ? <Fail name={wallet.problem} /> : null}
      </Panel>
    </section>
  );
}

export function Emergency({ t }: { t: T }) {
  const room = isHiddenPath('/uc/safe') ? null : '/uc/safe';
  const desk = useProduct() === 'desktop';
  const note = <p className="app-pline">{t('Emergency note')}</p>;
  return (
    <section aria-labelledby="where-emergency-title" data-testid="assets-emergency">
      <Panel title={<span id="where-emergency-title">{t('Emergency title')}</span>}>
        {desk ? (
          <>
            <p className="app-pline">{t('Emergency short')}</p>
            <details className="app-moneyfold">
              <summary>{t('Emergency more')}</summary>
              <div>{note}</div>
            </details>
          </>
        ) : (
          note
        )}
        {room ? (
          <div className="app-panelkeys">
            <Key variant="grey" href={room} data-testid="assets-freeze">
              {t('Freeze everything')}
            </Key>
          </div>
        ) : (
          <Fail name={t('Freeze not here')} icon="lock" />
        )}
      </Panel>
    </section>
  );
}
const LEVEL_WORD = { none: 'Level none', basic: 'Level basic', full: 'Level full', institutional: 'Level institutional' } as const;
const LEVEL_SENTENCE = {
  none: 'Level none sentence',
  basic: 'Level basic sentence',
  full: 'Level full sentence',
  institutional: 'Level institutional sentence',
} as const;

export function YourLevel({ t }: { t: T }) {
  const { api, userId } = useSession();
  const { resource } = useResource((signal) => api.call(IDENTITY_KYC_STATUS, { limit: 1 }, { signal }), `where-level:${userId ?? ''}`);
  const room = isHiddenPath('/verification') ? null : '/verification';
  const level = resource.status === 'ready' ? resource.data : null;
  return (
    <section aria-labelledby="where-level-title" data-testid="assets-level">
      <Panel
        title={<span id="where-level-title">{t('Level title')}</span>}
        action={
          level ? (
            <span data-testid="assets-level-tier" data-tier={level.tier}>
              <Tag>{t(LEVEL_WORD[level.tier])}</Tag>
            </span>
          ) : undefined
        }
      >
        {level ? (
          <p className="app-pline">
            {t(level.tier === 'basic' && level.tradingOnly ? 'Level basic trading sentence' : LEVEL_SENTENCE[level.tier])}{' '}
            {room ? (
              <a className="app-link" href={room}>
                {t('Level open')}
              </a>
            ) : null}
          </p>
        ) : resource.status === 'loading' ? (
          <p className="app-pline">{t('Level reading')}</p>
        ) : (
          <Fail name={t('Level unread')} />
        )}
      </Panel>
    </section>
  );
}
