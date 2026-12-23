import { coinName } from '@intafaced/contracts/coin-name';
import { Fragment, useRef, useState, type ReactNode } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { uiCopy } from '../../../../shared/ui-copy';
import { displayAmount, formatAmount, parseAmount } from '../../../../shared/money';
import { usePreferences } from '../../../../shared/preferences';
import { StepUpConfirm } from '../../../money';
import { withdrawStepUpCopy } from '../../../money';
import { depositCoin, useWallet } from '../../../protocol';
import { WalletAccountLink } from '../../../protocol';
import { isHiddenPath } from './deps';
import { useBalance } from '../futures/desk-view';
import { useFreshAsOf, useVenueRead } from '../../venue/shared-read';
import {
  canonicalDecimal,
  draftId,
  keys,
  type AsOf,
  type VenueBalance,
  type VenueMarket,
  type VenueUp,
  type VenueWithdrawal,
} from '../../venue-api';
import {
  Known,
  OutcomeLine,
  ReadProblem,
  VENUE_POLL_MS,
  useOwner,
  useVenueActions,
  useVenueApi,
  word,
  type ActionResult,
} from '../../venue/VenueKit';
import { venueCopy } from '../../venue/venue-copy';
import { spotVenueCopy } from './venue-copy';
import { useSupportedAssets, useWithdrawReview } from '../../../money';
import {
  WITHDRAW_UNLISTED_PLACES,
  depositPlaces,
  depositTransfer,
  listedPlaces,
  shortAddress,
  withdrawStep,
  type DepositRoute,
  type ListedPlaces,
} from './venue-desk';
import { DeskSessionLine } from '../../venue/VenueSession';
import { MoveFromSpending } from '../../account/MoveFromSpending';
import { routeBlock } from '../../account/move-route';
import { useSpendingHolds } from '../../account/spending-spaces';
import { stamp } from '../../../../shared/time';
import { usePractice } from '../../../../shared/practice';
import { PracticeMoves } from '../../../../shared/PracticeMoves';

const NOTE = { plain: 'lt-note', bad: 'lt-note lt-note-bad' } as const;

function useListed(asset: string, action: 'deposit' | 'withdraw', unlisted: number): ListedPlaces | 'loading' {
  const { resource } = useSupportedAssets();
  if (resource.status === 'loading') return 'loading';
  const rows = resource.status === 'ready' ? resource.data.assets : resource.failure.reason === 'forbidden' ? 'gated' : null;
  return listedPlaces(rows, asset, action, unlisted);
}

function ListedRefusal({ listed, asset, action }: { listed: ListedPlaces | 'loading'; asset: string; action: 'deposit' | 'withdraw' }) {
  const { t } = spotVenueCopy.useCopy();
  if (listed === 'loading') return <p className="lt-note">{t('Listed loading')}</p>;
  if (listed.ok) return null;
  const text =
    listed.why === 'unread'
      ? t('Listed unread')
      : listed.why === 'unlisted'
        ? t('Listed unlisted', { asset })
        : t(action === 'deposit' ? 'Listed closed deposit' : 'Listed closed withdraw', { asset });
  return (
    <p role="alert" className="lt-note lt-note-bad" data-testid="venue-listed-refusal">
      {text}
    </p>
  );
}

export function useClock(): (iso: string) => string {
  const { timeZone } = usePreferences();
  return (iso: string) => (Number.isNaN(Date.parse(iso)) ? iso : stamp(iso, timeZone));
}

export function flattenSplit(free: string, lot: string): { sell: string; left: string } | null {
  const f = parseAmount(free);
  const l = parseAmount(lot);
  if (l <= 0n || f < l) return null;
  const sell = (f / l) * l;
  return { sell: formatAmount(sell), left: formatAmount(f - sell) };
}

export function flattenable(free: string, lot: string): string | null {
  return flattenSplit(free, lot)?.sell ?? null;
}

function aboveZero(amount: string): boolean {
  return parseAmount(amount) > 0n;
}

export function VenueAccountPanel({
  market,
  balances,
  onDeposit,
  onWithdraw,
  onFlatten,
  withdrawal,
}: {
  status: VenueUp;
  market: VenueMarket;
  balances: AsOf<VenueBalance[]> | null;
  onDeposit: () => void;
  onWithdraw: () => void;
  onFlatten: (amount: string, left: string) => void;
  withdrawal: ReactNode;
}) {
  const { t } = spotVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const owner = useOwner();
  const clock = useClock();
  const balance = useBalance();
  const balancesAt = useFreshAsOf(balances);
  const rowOf = (asset: string) => balances?.value.find((b) => b.asset === asset) ?? null;
  const held = (
    <>
      {owner && balances
        ? [market.quoteAsset, market.baseAsset].map((asset) => {
            const row = rowOf(asset);
            const flatten = asset === market.baseAsset ? flattenSplit(row?.free ?? '0', market.lotSize) : null;
            return (
              <Fragment key={asset}>
                <dl className="lt-kv" data-asset={asset}>
                  <div>
                    <dt>{v('Asset')}</dt>
                    <dd>{asset}</dd>
                  </div>
                  <div>
                    <dt>{t('Free')}</dt>
                    <dd data-cell="free">
                      <span>
                        <span className="lt-num">{balance(displayAmount(row?.free ?? '0'))}</span> {asset}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>{t('Used')}</dt>
                    <dd data-cell="used">
                      <span>
                        <span className="lt-num">{balance(displayAmount(row?.locked ?? '0'))}</span> {asset}
                      </span>
                    </dd>
                  </div>
                  <div>
                    <dt>{t('As of')}</dt>
                    <dd className="lt-num">{clock(balancesAt ?? balances.asOf)}</dd>
                  </div>
                </dl>
                {flatten ? (
                  <>
                    <p className="lt-note" data-testid="venue-flatten-note">
                      {aboveZero(flatten.left)
                        ? t('Flatten note part', {
                            asset,
                            sell: balance(displayAmount(flatten.sell)),
                            left: balance(displayAmount(flatten.left)),
                            lot: displayAmount(market.lotSize),
                          })
                        : t('Flatten note', { asset })}
                    </p>
                    <p>
                      <Button tone="secondary" onClick={() => onFlatten(flatten.sell, flatten.left)}>
                        {t('Flatten', { asset })}
                      </Button>
                    </p>
                  </>
                ) : null}
              </Fragment>
            );
          })
        : null}
    </>
  );
  const about = (
    <>
      <p className="lt-note">{t('Venue account note')}</p>
      <VenueWalletRow />
      <DeskSessionLine />
    </>
  );
  return (
    <section className="lt-panel" aria-label={t('Venue account')} data-testid="venue-account">
      <h2 className="lt-panel-title">{t('Venue account')}</h2>
      {about}
      {held}
      <p>
        <Button tone="secondary" disabled={!owner} onClick={onDeposit}>
          {t('Deposit')}
        </Button>{' '}
        <Button tone="secondary" disabled={!owner} onClick={onWithdraw}>
          {t('Withdraw')}
        </Button>
      </p>
      {withdrawal}
    </section>
  );
}

export function VenueWalletRow({
  fold = null,
  tone = 'primary',
}: {
  fold?: { name: string; note: string } | null;
  tone?: 'primary' | 'secondary';
}) {
  const { t } = spotVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const wallet = useWallet();
  const address = wallet.address ? (
    <span className="lt-mono" data-testid="venue-wallet-address" title={wallet.address}>
      {wallet.address.toLowerCase()}
    </span>
  ) : null;
  const disconnect = (
    <Button tone="secondary" size={fold ? 'sm' : undefined} onClick={wallet.disconnect}>
      {v('Disconnect')}
    </Button>
  );
  const link = wallet.address ? (
    <WalletAccountLink address={wallet.address} href={isHiddenPath('/wallet/venue') ? null : '/wallet/venue'} />
  ) : null;
  return (
    <>
      {wallet.status === 'connected' && wallet.address ? (
        <div>
          {fold ? (
            <details className="sm-risk-info spot-wallet">
              <summary>
                {fold.name} {address}
              </summary>
              <p className="lt-note">{fold.note}</p>
              <div className="lt-row">
                {disconnect} {link}
              </div>
            </details>
          ) : (
            <>
              <p>
                {t('Connected')}: {address} {disconnect}
              </p>
              {link}
            </>
          )}
          {wallet.guard && !wallet.guard.ok ? (
            <p role="alert">
              {v('Wrong network', { observed: String(wallet.guard.observed ?? ''), configured: String(wallet.guard.configured) })}{' '}
              <Button tone="primary" onClick={() => void wallet.switchNetwork()}>
                {v('Switch network')}
              </Button>
            </p>
          ) : null}
        </div>
      ) : wallet.wallets.length === 0 ? (
        <p className="lt-note">{v('No wallet')}</p>
      ) : (
        <p>
          {wallet.wallets.map((entry) => (
            <Button tone={tone} key={entry.info.uuid} disabled={wallet.status === 'connecting'} onClick={() => void wallet.connect(entry)}>
              {v('Connect wallet', { name: entry.info.name })}
            </Button>
          ))}
        </p>
      )}
      {wallet.problem ? (
        <p className="lt-note lt-note-bad" role="alert">
          {wallet.problem}
        </p>
      ) : null}
    </>
  );
}

export function DepositDialog({
  route,
  owner,
  venueName,
  onMoved,
  onClose,
}: {
  route: DepositRoute | null;
  owner: string;
  venueName: string;
  onMoved: () => void;
  onClose: () => void;
}) {
  const { t } = spotVenueCopy.useCopy();
  const closeLabel = uiCopy.useCopy().t('closeDialog');
  const wallet = useWallet();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState<{ good: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const spendingHolds = useSpendingHolds() && routeBlock(route) === null;
  const practice = usePractice();
  const [fromSpending, setFromSpending] = useState(false);
  const asset = route ? depositCoin(route) : '';
  const listed = useListed(asset, 'deposit', route?.tokenDecimals ?? 0);
  const places = route && listed !== 'loading' && listed.ok ? depositPlaces(route, listed.places) : null;
  const fromList = listed !== 'loading' && listed.ok && listed.from === 'list';

  async function send() {
    if (busy) return;
    setNote(null);
    if (!route) return setNote({ good: false, text: t('Deposit no route') });
    if (places === null) return;
    if (wallet.chainId !== null && wallet.chainId !== route.chainId)
      return setNote({ good: false, text: t('Deposit wrong network', { chainId: String(route.chainId) }) });
    const transfer = depositTransfer(route, amount, places);
    if (!transfer) return setNote({ good: false, text: t('Deposit amount bad', { asset, count: String(places) }) });
    setBusy(true);
    const sent = await wallet.sign({ kind: 'transaction', to: transfer.to, data: transfer.data });
    setBusy(false);
    if (sent.status === 'sent') setNote({ good: true, text: t('Deposit sent', { amount: canonicalDecimal(amount), asset }) });
    else if (sent.status === 'rejected') setNote({ good: false, text: t('Deposit rejected') });
    else setNote({ good: false, text: t('Deposit failed', { detail: sent.status === 'failed' ? sent.message : '' }) });
  }

  if (practice)
    return (
      <Sheet open title={t('Deposit title')} onClose={onClose} closeLabel={closeLabel}>
        <PracticeMoves />
      </Sheet>
    );
  return (
    <Sheet open title={t('Deposit title')} onClose={onClose} closeLabel={closeLabel}>
      <div className="lt-stack" data-testid="venue-deposit">
        {route && fromSpending ? (
          <MoveFromSpending owner={owner} venueName={venueName} onMoved={onMoved} />
        ) : route ? (
          <>
            {spendingHolds ? (
              <Button tone="secondary" onClick={() => setFromSpending(true)}>
                {t('Use spending')}
              </Button>
            ) : null}
            <p className="lt-note">{t('Deposit why', { asset })}</p>
            <Field
              label={t('Deposit amount', { asset })}
              name="venue-deposit-amount"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <dl className="lt-kv">
              <div>
                <dt>{t('Deposit to')}</dt>
                <dd className="lt-mono">{route.address}</dd>
              </div>
              <div>
                <dt>{t('Deposit token')}</dt>
                <dd className="lt-mono">
                  {asset} · {route.token}
                </dd>
              </div>
              <div>
                <dt>{t('Deposit network')}</dt>
                <dd className="lt-num">{route.chainId}</dd>
              </div>
              {places !== null && fromList ? (
                <div>
                  <dt>{t('Decimal places')}</dt>
                  <dd className="lt-num">{places}</dd>
                </div>
              ) : null}
            </dl>
            <ListedRefusal listed={listed} asset={asset} action="deposit" />
            <Button tone="primary" disabled={busy || amount.trim() === '' || places === null} onClick={() => void send()}>
              {t('Deposit send')}
            </Button>
          </>
        ) : (
          <p role="alert">{t('Deposit no route')}</p>
        )}
        {busy ? <p className="lt-note">{t('Waiting wallet')}</p> : null}
        {note ? (
          <p role={note.good ? 'status' : 'alert'} className={note.good ? NOTE.plain : NOTE.bad}>
            {note.text}
          </p>
        ) : null}
      </div>
    </Sheet>
  );
}

export function WithdrawDialog({
  owner,
  status,
  onClose,
  onSigned,
}: {
  owner: string;
  status: VenueUp;
  onClose: () => void;
  onSigned: (nonce: string) => void;
}) {
  const { t } = spotVenueCopy.useCopy();
  const v = venueCopy.useCopy().t;
  const s = withdrawStepUpCopy.useCopy().t;
  const closeLabel = uiCopy.useCopy().t('closeDialog');
  const { run } = useVenueActions(owner);
  const draft = useRef(draftId());
  const [amount, setAmount] = useState('');
  const [stepUp, setStepUp] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ActionResult | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const venue = useVenueApi();
  const summary = useVenueRead((signal) => venue.accountSummary(owner, signal), `withdraw-from:${owner}`, VENUE_POLL_MS);
  const asset = summary.data?.value.asset ?? null;
  const coin = asset ? depositCoin({ asset }) : '';
  const listed = useListed(coin, 'withdraw', WITHDRAW_UNLISTED_PLACES);
  const places = asset && listed !== 'loading' && listed.ok ? listed.places : null;
  const fromList = listed !== 'loading' && listed.ok && listed.from === 'list';
  const withdrawalKey = keys.withdraw(owner, draft.current);
  const practice = usePractice();
  const review = useWithdrawReview(owner, asset, coin, amount);
  let canonical: string | null = null;
  try {
    canonical = amount.trim() ? canonicalDecimal(amount) : null;
  } catch {
    canonical = null;
  }

  function press() {
    setProblem(null);
    if (places === null) return;
    const next = withdrawStep(amount, null, places);
    if (next.step === 'refuse' || !canonical)
      return setProblem(amount.trim() === '' ? t('Withdraw amount bad') : t('Withdraw places bad', { asset: coin, count: String(places) }));
    setStepUp(true);
  }

  async function signed(stepUpApprovalId: string) {
    if (places === null || asset === null) return;
    const next = withdrawStep(amount, { id: stepUpApprovalId }, places);
    if (next.step !== 'sign' || !canonical) return;
    setStepUp(false);
    setBusy(true);
    const answer = await run(
      { kind: 'withdraw', asset, amount: canonical, destination: owner, withdrawalKey, ...(review.route ? { route: review.route } : {}) },
      { stepUpApprovalId: next.stepUpApprovalId },
    );
    setBusy(false);
    const changed = answer.kind === 'refused' ? review.changed(answer.code) : null;
    if (changed) {
      draft.current = draftId();
      return setProblem(changed);
    }
    setResult(answer);
    const nonce = answer.kind === 'outcome' && answer.outcome.accepted ? answer.nonce : answer.kind === 'unknown' ? answer.nonce : null;
    if (nonce) {
      onSigned(nonce);
      onClose();
    }
  }

  if (practice)
    return (
      <Sheet open title={t('Withdraw title')} onClose={onClose} closeLabel={closeLabel}>
        <PracticeMoves />
      </Sheet>
    );
  return (
    <>
      <Sheet open title={t('Withdraw title')} onClose={onClose} closeLabel={closeLabel}>
        <div className="lt-stack" data-testid="venue-withdraw">
          <ReadProblem failure={summary.failure} venueName={status.venue.displayName} />
          <Field
            label={t('Withdraw amount', { asset: coin })}
            name="venue-withdraw-amount"
            inputMode="decimal"
            value={amount}
            disabled={busy}
            onChange={(e) => {
              setAmount(e.target.value);
              setResult(null);
              draft.current = draftId();
            }}
          />
          <p>
            {t('Withdraw to')}:{' '}
            <span className="lt-num" title={owner}>
              {shortAddress(owner)}
            </span>
          </p>
          <dl className="lt-kv" data-testid="venue-withdraw-review">
            {asset
              ? review.lines.map((line) => (
                  <div key={line.label}>
                    <dt>{line.label}</dt>
                    <dd className="lt-num">{line.value}</dd>
                  </div>
                ))
              : null}
            {places !== null && fromList ? (
              <div>
                <dt>{t('Decimal places')}</dt>
                <dd className="lt-num">{places}</dd>
              </div>
            ) : null}
          </dl>
          {review.warning ? (
            <p className="lt-note lt-note-bad" role="alert">
              {review.warning}
            </p>
          ) : null}
          {asset ? <ListedRefusal listed={listed} asset={coin} action="withdraw" /> : null}
          {problem ? (
            <p className="lt-note lt-note-bad" role="alert">
              {problem}
            </p>
          ) : null}
          {busy ? <p className="lt-note">{v('Waiting wallet')}</p> : null}
          <OutcomeLine result={result} owner={owner} />
          <Button tone="primary" disabled={busy || places === null || !review.ready} onClick={press}>
            {t('Withdraw send')}
          </Button>
        </div>
      </Sheet>
      {stepUp && canonical && asset ? (
        <Sheet open title={s('title')} onClose={() => setStepUp(false)} closeLabel={closeLabel}>
          <StepUpConfirm
            request={() => ({
              scope: 'trade.step_up.venue.withdraw',
              purpose: 'venue.withdraw',
              target: withdrawalKey,
              amount: canonical!,
              fields: { withdrawalKey, owner, subAccount: '', asset, amount: canonical!, destination: owner },
            })}
            words={{
              why: v('Withdraw step up why'),
              code: s('code'),
              codeHint: v('Authenticator hint'),
              codeShort: v('Enter six'),
              noFactor: v('No factor'),
            }}
            disabled={busy}
            onApproved={(id) => void signed(id)}
          />
        </Sheet>
      ) : null}
    </>
  );
}

export function WithdrawalTracker({ owner, nonce }: { owner: string; nonce: string }) {
  const venue = useVenueApi();
  const tracked = useVenueRead((signal) => venue.withdrawal(owner, nonce, signal), `w:${owner}:${nonce}`, VENUE_POLL_MS);
  const value = tracked.data?.value ?? null;
  if (!value || !tracked.data) return null;
  return <WithdrawalLine withdrawal={value} asOf={tracked.data.asOf} />;
}

export function WithdrawalLine({ withdrawal, asOf }: { withdrawal: VenueWithdrawal; asOf: string }) {
  const v = venueCopy.useCopy().t;
  const { t } = spotVenueCopy.useCopy();
  const clock = useClock();
  const balance = useBalance();
  return (
    <dl className="lt-kv" data-testid="venue-withdrawal" data-status={withdrawal.status} data-nonce={withdrawal.nonce}>
      <div>
        <dt>{v('Withdrawal status')}</dt>
        <dd>{word(v, 'withdrawal', withdrawal.status)}</dd>
      </div>
      <div>
        <dt>{v('Amount')}</dt>
        <dd className="lt-num">
          {balance(displayAmount(withdrawal.amount))} {coinName(withdrawal.asset)}
        </dd>
      </div>
      <div>
        <dt>{v('Withdrawal fee')}</dt>
        <dd className="lt-num" data-cell="fee">
          <Known value={withdrawal.fee} render={(fee) => balance(displayAmount(fee))} />
        </dd>
      </div>
      <div>
        <dt>{t('As of')}</dt>
        <dd className="lt-num">{clock(asOf)}</dd>
      </div>
    </dl>
  );
}
