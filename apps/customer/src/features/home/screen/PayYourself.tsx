import { RefusalCode } from '../../../shared/RefusalCode';
/**
 * Pay yourself from your trading, on Home (J-bank-31). "Spendable now" is the partner balance, the venue's withdrawable
 * figure and the wallet's stablecoins, each with its own source and time, with "Locked in trades" apart, from the venue.
 * Paying yourself is ONE venue withdrawal, signed once in the person's own wallet after a fresh second factor, straight
 * to their own account at the partner (its pay-in); the room then shows where the money is at every moment, as each
 * source last reported it: the venue's withdrawal, the partner's credit, the card. INTAFACED holds none of it and the
 * ledger posts nothing. A weekly rule prepares a move that waits for the same one signature; nothing moves without it.
 */
import { useId, useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import { Button, EmptyState, Field } from '@intafaced/ui/lit';
import { displayAmount } from '../../../shared/money';
import { useSession } from '../../session';
import { StepUpConfirm } from '../../money';
import type { StepUpBegin } from '../../account';
import { useWallet } from '../../protocol';
import type { TypedDataDocument } from '../../protocol';
import { networkLabel, usePolled } from '../../protocol';
import {
  canonicalAmount,
  createVenueAccountApi,
  withDomainTypes,
  withdrawalAfter,
  type VenueWithdrawal,
  type VenueWithdrawalTerms,
} from '../../protocol';
import type { VenueUp } from '../../trade';
import type { PartnerRead } from '../../money';
import type { VenueRow, WalletRead } from '../../money';
import { payYourselfCopy } from './pay-yourself-copy';
import {
  PAY_ASSET,
  creditFor,
  lockedInTrades,
  manualMoveKey,
  onItsWay,
  payRefusal,
  sourceFigure,
  spendableNow,
  venueFigures,
  type PayInCredit,
  type SourceFigure,
  type PayMove,
  type PayYourselfSummary,
} from './pay-yourself';
import { BANK_CARDS_LIST, BANK_CARDS_PARTNER_HELD } from '@intafaced/contracts/bank-cards-procedures';
import {
  BANK_PAY_YOURSELF_SUMMARY,
  BANK_PAY_YOURSELF_RECORD,
  BANK_PAY_YOURSELF_SET_RULE,
} from '@intafaced/contracts/bank-pay-yourself-procedures';
import { type ProcedureOutput } from '@intafaced/contracts/procedure';
import { localeDateTime, localeTime } from '@intafaced/i18n/display';

type T = ReturnType<typeof payYourselfCopy.useCopy>['t'];
const WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'] as const;
const READ_EVERY_MS = 2_000;

function At({ iso }: { iso: string | null | undefined }) {
  if (!iso) return null;
  return <time dateTime={iso}>{localeTime(new Date(iso))}</time>;
}

interface Ask {
  readonly moveKey: string;
  readonly amount: string;
  readonly terms: VenueWithdrawalTerms | null;
  readonly phase: 'review' | 'stepUp';
}

export default function PayYourself({
  owner,
  status,
  partner,
  venue,
  wallet: walletRead,
  fold = false,
}: {
  /**
   * Home's rail (the owner's Home A): the figures stay on the face, and each source line and note sits behind "How this
   * is worked out", closed by default and kept in the page. Without it every line shows, as Pro Home draws it.
   */
  fold?: boolean;
  owner: string;
  status: VenueUp;
  partner: PartnerRead;
  venue: { data: { asOf: string; rows: VenueRow[] } | null; failure: unknown };
  wallet: { data: WalletRead | null };
}) {
  const { t } = payYourselfCopy.useCopy();
  const { api, userId } = useSession();
  const wallet = useWallet();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const summary = usePolled((signal) => api.call(BANK_PAY_YOURSELF_SUMMARY, undefined, { signal }), `payYourself:${userId}`, READ_EVERY_MS);
  const [amount, setAmount] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [refusal, setRefusal] = useState<{ title: string; body: string; code?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // A signed withdrawal whose submit answer was lost (withdrawalAfter: 'follow-then-retry'): it may be at the venue, so
  // until the venue's record of its nonce reads back, the next press retries this same key, never a second withdrawal.
  const [unsettled, setUnsettled] = useState<{ moveKey: string; nonce: string } | null>(null);
  const [howOpen, setHowOpen] = useState(false);
  const howId = useId();

  const partnerName = partner.state === 'read' ? partner.label : t('partPartnerUnnamed');
  const partName = (id: SourceFigure['id']): string =>
    id === 'partner'
      ? t('partPartner', { name: partnerName })
      : id === 'venue'
        ? t('partVenue', { name: status.venue.displayName })
        : t('partWallet');
  const venueRows = venue.data?.rows ?? [];
  const { withdrawable } = venueFigures(venueRows);
  const parts = spendableNow([
    sourceFigure('partner', partner.state === 'read' ? { state: 'read', asOf: partner.asOf, rows: partner.rows } : partner),
    sourceFigure(
      'venue',
      venue.data
        ? { state: 'read', asOf: venue.data.asOf, rows: venueRows.map((r) => ({ asset: r.asset, amount: r.withdrawable })) }
        : { state: venue.failure ? 'unread' : 'reading' },
    ),
    sourceFigure(
      'wallet',
      !walletRead.data
        ? { state: 'reading' }
        : walletRead.data.ok
          ? { state: 'read', asOf: walletRead.data.asOf, rows: walletRead.data.rows.map((r) => ({ asset: r.symbol, amount: r.amount })) }
          : { state: 'unread' },
    ),
  ]);
  const s = summary.data;
  const realised = s && !('unread' in s.realised) ? s.realised : null;
  const shownAmount = amount ?? (realised && /[1-9]/.test(realised.amount) && !realised.amount.startsWith('-') ? realised.amount : '');

  async function begin(moveKey: string, value: string) {
    if (busy) return;
    setRefusal(null);
    setBusy(true);
    try {
      const terms = await account.withdrawalTerms(owner, PAY_ASSET);
      const published = terms.ok ? terms.data.value : null;
      const fee = published && published.fee.known ? published.fee.value : null;
      const why = payRefusal(value, withdrawable, fee);
      if (why === 'amount') return setRefusal({ title: t('amountTitle'), body: t('amountBody') });
      if (why === 'above_withdrawable')
        return setRefusal({
          title: t('aboveTitle'),
          body: t('aboveBody', { withdrawable: displayAmount(withdrawable) }),
          code: 'bank.above_withdrawable',
        });
      setAsk({ moveKey, amount: canonicalAmount(value) ?? value, terms: published, phase: 'review' });
    } finally {
      setBusy(false);
    }
  }

  const stepUp = (a: Ask, destination: string): StepUpBegin => ({
    scope: 'trade.step_up.venue.withdraw',
    purpose: 'venue.withdraw',
    target: a.moveKey,
    amount: a.amount,
    fields: { withdrawalKey: a.moveKey, owner, subAccount: '', asset: PAY_ASSET, amount: a.amount, destination },
  });

  async function send(a: Ask, destination: string, stepUpApprovalId: string | null) {
    if (busy) return;
    setBusy(true);
    try {
      const prepared = await account.prepareWithdrawal({
        owner,
        asset: PAY_ASSET,
        amount: a.amount,
        destination,
        withdrawalKey: a.moveKey,
        stepUpApprovalId,
      });
      if (!prepared.ok) {
        setAsk(null);
        return setRefusal({ title: t('refusedTitle'), body: t('refusedBody', { detail: prepared.message }), code: prepared.code });
      }
      const typedData = withDomainTypes(prepared.data.prepared.typedData) as TypedDataDocument;
      const signed = await wallet.sign({ kind: 'typedData', typedData });
      if (signed.status !== 'signed') {
        setAsk(null);
        return setRefusal({ title: t('refusedTitle'), body: signed.status === 'rejected' ? t('signRejected') : t('signFailed') });
      }
      const submitted = await account.submit(prepared.data.actionKey, {
        digest: prepared.data.prepared.digest,
        signature: signed.signature,
        signedBy: owner,
      });
      setAsk(null);
      if (!submitted.ok) {
        if (withdrawalAfter({ at: 'submit', failed: submitted.reason }) === 'new')
          return setRefusal({ title: t('refusedTitle'), body: t('refusedBody', { detail: submitted.message }), code: submitted.code });
        // The answer was lost: the venue may have it. Record the move by its key and nonce so the tracker follows the
        // venue's record, and keep the key, so a press before that record reads back is the same withdrawal.
        const nonce = prepared.data.prepared.nonce;
        setUnsettled({ moveKey: a.moveKey, nonce });
        const recorded = await api.call(BANK_PAY_YOURSELF_RECORD, { moveKey: a.moveKey, owner, nonce, amount: a.amount });
        summary.reload();
        return setRefusal({
          title: t('uncertainTitle'),
          body: recorded.ok
            ? t('uncertainBody', { detail: submitted.message })
            : t('uncertainUnsavedBody', { detail: `${submitted.message} ${recorded.message}` }),
          code: recorded.ok ? submitted.code : recorded.code,
        });
      }
      const outcome = submitted.data.outcome;
      if (outcome.definite && !outcome.accepted)
        return setRefusal({
          title: t('refusedTitle'),
          body: t('refusedBody', { detail: outcome.refusal.detail }),
          code: `trade.venue.${outcome.refusal.code}`,
        });
      // The venue took it (or may have): the move is recorded by its key and the venue's nonce; the venue's record decides.
      const recorded = await api.call(BANK_PAY_YOURSELF_RECORD, {
        moveKey: a.moveKey,
        owner,
        nonce: prepared.data.prepared.nonce,
        amount: a.amount,
      });
      setAmount(null);
      setUnsettled(null);
      summary.reload();
      // The venue has the withdrawal, so the money is on its way either way; a move not saved here is said, never hidden.
      if (!recorded.ok)
        setRefusal({ title: t('recordFailedTitle'), body: t('recordFailedBody', { detail: recorded.message }), code: recorded.code });
    } finally {
      setBusy(false);
    }
  }

  const payIn = s && !('unset' in s.payIn) ? s.payIn : null;
  const lastSent = s?.moves.find((m) => m.status === 'sent') ?? null;
  const prepared = s?.moves.filter((m) => m.status === 'prepared') ?? [];

  return (
    <div className="lt-stack" data-testid="pay-yourself-home" id={howId} data-how={fold ? (howOpen ? 'open' : 'closed') : undefined}>
      <section aria-label={t('spendableTitle')} data-testid="spendable-now" className="lt-stack">
        {fold ? (
          <div className="lt-title-row">
            <h2>{t('spendableTitle')}</h2>
            <Button
              tone="quiet"
              size="sm"
              onClick={() => setHowOpen((open) => !open)}
              aria-expanded={howOpen}
              aria-controls={howId}
              aria-label={t('howTitle')}
            >
              <Info size={16} aria-hidden="true" />
            </Button>
          </div>
        ) : (
          <h2>{t('spendableTitle')}</h2>
        )}
        {parts.total !== null ? (
          <>
            <p data-testid="spendable-total">{t('spendableTotal', { amount: displayAmount(parts.total) })}</p>
            {parts.notCounted.length > 0 ? (
              <p className="lt-hint" data-testid="spendable-not-counted">
                {t('spendableNotCounted', { names: parts.notCounted.map(partName).join(', ') })}
              </p>
            ) : null}
          </>
        ) : (
          // No figure to add up: the kit's empty state says why, never a bare line of text.
          <div data-testid="spendable-no-total">
            {parts.parts.some((part) => part.state === 'reading') ? (
              <EmptyState title={t('partReading')} />
            ) : (
              <EmptyState title={t('spendableNoTotalTitle')} body={t('spendableNoTotalBody')} />
            )}
          </div>
        )}
        <p className="lt-hint" data-how-line="">
          {t('spendableNote')}
        </p>
        <ul>
          {parts.parts.map((part) => (
            <li key={part.id} data-spendable={part.id}>
              <span data-part-name>{partName(part.id)}</span>{' '}
              {part.state === 'read' ? (
                <>
                  <strong data-part-amount>{displayAmount(part.amount)} USD</strong>{' '}
                  <span className="lt-hint" data-part-source>
                    {part.id === 'partner' ? t('sourcePartner') : part.id === 'venue' ? t('sourceVenue') : t('sourceWallet')}, {t('asOf')}{' '}
                    <At iso={part.asOf} />
                  </span>
                </>
              ) : (
                <span className="lt-hint">{part.state === 'reading' ? t('partReading') : t('partNotCounted')}</span>
              )}
            </li>
          ))}
        </ul>
        {s && onItsWay(s.credits).length > 0 ? (
          <div data-testid="on-its-way">
            <h3>{t('onItsWayTitle')}</h3>
            <p className="lt-hint">{t('onItsWayNote')}</p>
            <ul>
              {onItsWay(s.credits).map((c) => (
                <li key={c.key} data-credit={c.txHash}>
                  {c.from === owner.toLowerCase()
                    ? c.held
                      ? t('onItsWayWalletHeld', { amount: displayAmount(c.amount), partner: partnerName })
                      : t('onItsWayWalletLine', { amount: displayAmount(c.amount), partner: partnerName })
                    : c.held
                      ? t('onItsWayHeld', { amount: displayAmount(c.amount), partner: partnerName })
                      : t('onItsWayLine', { amount: displayAmount(c.amount), partner: partnerName })}{' '}
                  <At iso={c.seenAt} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      <section aria-label={t('lockedTitle')} data-testid="locked-in-trades">
        <h3>{t('lockedTitle')}</h3>
        {venue.data ? (
          <p>
            <strong data-locked-amount>{displayAmount(lockedInTrades(venueRows))} USD</strong>{' '}
            <span className="lt-hint" data-how-line="">
              {t('sourceVenue')}, {t('asOf')} <At iso={venue.data.asOf} />
            </span>
          </p>
        ) : (
          <p className="lt-hint">{venue.failure ? t('partUnread') : t('partReading')}</p>
        )}
        <p className="lt-hint" data-how-line="">
          {t('lockedNote')}
        </p>
      </section>

      <section aria-label={t('payTitle')} data-testid="pay-yourself" className="lt-stack">
        <h2>{t('payTitle')}</h2>
        {!s ? (
          <p className="lt-hint">{t('partReading')}</p>
        ) : !payIn ? (
          <p data-testid="pay-in-unset">{t('payInUnset')}</p>
        ) : 'unread' in s.realised ? (
          <p data-testid="realised-unread">
            {t('realisedUnread')} <code>{s.realised.unread}</code>
          </p>
        ) : (
          <>
            <p data-testid="realised-profit">
              {t('realised', { amount: displayAmount(s.realised.amount) })} ({lastSent ? t('realisedSince') : t('realisedEver')}),{' '}
              {t('asOf')} <At iso={s.realised.asOf} />
            </p>
            {shownAmount === '' && !ask ? <p className="lt-hint">{t('realisedNone')}</p> : null}
            {!ask ? (
              <div className="lt-stack">
                <Field label={t('amountLabel')} inputMode="decimal" value={shownAmount} onChange={(e) => setAmount(e.target.value)} />
                <Button
                  tone={fold ? 'secondary' : 'primary'}
                  disabled={busy}
                  onClick={() => void begin(unsettled?.moveKey ?? manualMoveKey(owner, Date.now()), shownAmount)}
                >
                  {t('payButton', { amount: displayAmount(canonicalAmount(shownAmount) ?? '0', 2) })}
                </Button>
              </div>
            ) : null}
          </>
        )}
        {refusal ? (
          <div role="alert" data-testid="pay-refusal">
            <strong>{refusal.title}</strong>
            <p>{refusal.body}</p>
            <RefusalCode code={refusal.code} />
          </div>
        ) : null}
        {ask && payIn ? (
          <Review ask={ask} t={t} partner={partnerName} partnerFee={s?.partnerFee ?? null}>
            {ask.phase === 'review' ? (
              <div className="lt-stack">
                <Button tone="primary" disabled={busy} onClick={() => setAsk({ ...ask, phase: 'stepUp' })}>
                  {t('continue')}
                </Button>
                <Button tone="secondary" disabled={busy} onClick={() => setAsk(null)}>
                  {t('cancel')}
                </Button>
              </div>
            ) : (
              <div data-pay-step-up>
                <StepUpConfirm
                  key={ask.moveKey}
                  request={() => stepUp(ask, payIn.address)}
                  words={{
                    why: t('stepUpWhy'),
                    code: t('stepUpCode'),
                    codeHint: t('stepUpCodeHint'),
                    codeShort: t('stepUpCodeShort'),
                    noFactor: t('stepUpNoFactor'),
                    sendWithout: t('stepUpSendWithout'),
                  }}
                  disabled={busy}
                  onApproved={(id) => void send(ask, payIn.address, id)}
                />
                <Button tone="secondary" disabled={busy} onClick={() => setAsk(null)}>
                  {t('cancel')}
                </Button>
              </div>
            )}
          </Review>
        ) : null}
        {lastSent && s ? (
          <Tracker
            move={lastSent}
            summary={s}
            owner={owner}
            t={t}
            partner={partnerName}
            account={account}
            onVenueRecord={(nonce) => setUnsettled((u) => (u?.nonce === nonce ? null : u))}
          />
        ) : null}
        {prepared.map((m) => (
          <div key={m.id} data-testid="prepared-move" className="lt-stack">
            <h3>{t('preparedTitle')}</h3>
            <p>
              {t('preparedLine', {
                amount: displayAmount(m.amount),
                from: m.windowFrom ? localeDateTime(new Date(m.windowFrom)) : '',
                to: m.windowTo ? localeDateTime(new Date(m.windowTo)) : '',
              })}
            </p>
            {!ask ? (
              <Button tone="primary" disabled={busy} onClick={() => void begin(m.moveKey, m.amount)}>
                {t('preparedSign', { amount: displayAmount(m.amount, 2) })}
              </Button>
            ) : null}
          </div>
        ))}
        {s && payIn ? <Rule summary={s} t={t} onSaved={() => summary.reload()} /> : null}
      </section>

      {s && payIn ? <FromWallet payIn={payIn} credits={s.credits} partner={partnerName} partnerFee={s.partnerFee} t={t} /> : null}
    </div>
  );
}

/**
 * Adding to the partner account from the person's own wallet (J-ops-console-27 #6): the partner's pay-in address for this
 * person, as the partner gives it, and the way to Send in their wallet with it filled in. The wallet signs and sends the
 * transfer itself; the partner credits it after its confirmations. Each pay-in the partner has seen is listed as the
 * partner reports it, pending or available, with the partner's fee or "not known". INTAFACED holds none of it.
 */
function FromWallet({
  payIn,
  credits,
  partner,
  partnerFee,
  t,
}: {
  payIn: Extract<PayYourselfSummary['payIn'], { address: string }>;
  credits: readonly PayInCredit[];
  partner: string;
  partnerFee: string | null;
  t: T;
}) {
  const send = `/wallet/send?${new URLSearchParams({ to: payIn.address, token: payIn.token }).toString()}`;
  const newest = [...credits].sort((a, b) => Date.parse(b.seenAt) - Date.parse(a.seenAt));
  const network = networkLabel(payIn.chainId).name;
  // The partner credits any transfer above zero (svc-bank `partner/pay_in.rs` skips only a zero one): one smallest unit.
  const minimum = payIn.tokenDecimals > 0 ? `0.${'0'.repeat(payIn.tokenDecimals - 1)}1` : '1';
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  return (
    <section aria-label={t('fromWalletTitle', { partner })} data-testid="pay-in-route" className="lt-stack">
      <h2>{t('fromWalletTitle', { partner })}</h2>
      <p className="lt-hint">{t('fromWalletNote', { partner, n: String(payIn.confirmations) })}</p>
      <dl>
        <div>
          <dt>{t('fromWalletAddress')}</dt>
          <dd data-pay-in="address">
            {/* One line, scrolled sideways on a narrow phone, never broken mid-address. */}
            <div className="lt-scroll-x">
              <code className="lt-mono lt-nowrap" dir="ltr">
                {payIn.address}
              </code>{' '}
              <span data-pay-in="label">{t('TEST')}</span>
            </div>
          </dd>
        </div>
        <div>
          <dt>{t('fromWalletNetwork')}</dt>
          <dd data-pay-in="network" data-chain-id={String(payIn.chainId)}>
            {network}
          </dd>
        </div>
        <div>
          <dt>{t('fromWalletAsset')}</dt>
          <dd data-pay-in="asset">{payIn.asset}</dd>
        </div>
        <div>
          <dt>{t('fromWalletToken')}</dt>
          <dd data-pay-in="token">
            {t('fromWalletTokenOn', { asset: payIn.asset, network })}{' '}
            <bdi className="lt-mono lt-hint" dir="ltr">
              {payIn.token}
            </bdi>
          </dd>
        </div>
        <div>
          <dt>{t('fromWalletMinimum')}</dt>
          <dd data-pay-in="minimum">{t('fromWalletMinimumValue', { amount: minimum, asset: payIn.asset })}</dd>
        </div>
        <div>
          <dt>{t('fromWalletTime')}</dt>
          <dd data-pay-in="time">{t('fromWalletTimeValue', { n: String(payIn.confirmations), network })}</dd>
        </div>
        <div>
          <dt>{t('fromWalletPartnerFee')}</dt>
          <dd data-pay-in="partner-fee">{partnerFee !== null ? `${displayAmount(partnerFee)} ${payIn.asset}` : t('notKnown')}</dd>
        </div>
      </dl>
      <p className="lt-hint" role="note" data-pay-in="wrong-chain">
        {t('fromWalletWrongChain', { asset: payIn.asset, network })}
      </p>
      <Button
        tone="secondary"
        onClick={() => {
          if (!navigator.clipboard) return setCopied('failed');
          navigator.clipboard.writeText(payIn.address).then(
            () => setCopied('copied'),
            () => setCopied('failed'),
          );
        }}
      >
        {t('fromWalletCopy')}
      </Button>
      {copied !== 'idle' ? <p role="status">{copied === 'copied' ? t('fromWalletCopied') : t('fromWalletCopyFailed')}</p> : null}
      <a href={send} data-pay-in="send">
        {t('fromWalletSend')}
      </a>
      {newest.length > 0 ? (
        <ul data-testid="pay-in-credits">
          {newest.map((c) => (
            <li key={c.key} data-pay-in-credit={c.txHash} data-status={c.status}>
              <strong data-credit-amount>
                {displayAmount(c.amount)} {payIn.asset}
              </strong>{' '}
              <span data-credit-state>
                {c.status === 'available'
                  ? t('stateAvailable')
                  : c.held
                    ? t('stateHeld')
                    : `${t('statePending')}, ${t('partnerConfirmations', { n: String(c.confirmations), m: String(c.required) })}`}
              </span>
              {', '}
              <span className="lt-hint" data-credit-source>
                {t('sourcePartner')}, {t('asOf')} <At iso={c.availableAt ?? c.seenAt} />
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="lt-hint" data-testid="pay-in-none">
          {t('fromWalletNone')}
        </p>
      )}
    </section>
  );
}

function Review({
  ask,
  t,
  partner,
  partnerFee,
  children,
}: {
  ask: Ask;
  t: T;
  partner: string;
  partnerFee: string | null;
  children: React.ReactNode;
}) {
  const terms = ask.terms;
  return (
    <div data-testid="pay-review" className="lt-stack">
      <h3>{t('reviewTitle')}</h3>
      <dl>
        <dt>{t('reviewAmount')}</dt>
        <dd data-review="amount">{displayAmount(ask.amount)} USDC</dd>
        <dt>{t('reviewTo')}</dt>
        <dd data-review="to">{t('reviewToValue', { partner })}</dd>
        <dt>{t('reviewVenueFee')}</dt>
        <dd data-review="venue-fee">{terms && terms.fee.known ? `${displayAmount(terms.fee.value)} USDC` : t('notKnown')}</dd>
        <dt>{t('reviewNetworkFee')}</dt>
        <dd data-review="network-fee">
          {terms && terms.networkFee.known ? `${displayAmount(terms.networkFee.value)} USDC` : t('notKnown')}
        </dd>
        <dt>{t('reviewPartnerFee')}</dt>
        <dd data-review="partner-fee">{partnerFee !== null ? `${displayAmount(partnerFee)} USDC` : t('notKnown')}</dd>
        <dt>{t('reviewArrival')}</dt>
        <dd data-review="arrival">
          {terms && terms.arrivalSeconds !== null ? t('reviewArrivalValue', { seconds: String(terms.arrivalSeconds) }) : t('notPublished')}
        </dd>
      </dl>
      <p className="lt-hint">{t('reviewSign')}</p>
      {children}
    </div>
  );
}

/** Where the last move's money is, as each source last reported it: the venue's withdrawal, the partner's credit, the card. */
function Tracker({
  move,
  summary,
  owner,
  t,
  partner,
  account,
  onVenueRecord,
}: {
  /** The venue's record of this move's nonce read back: a withdrawal whose submit answer was lost is settled. */
  onVenueRecord: (nonce: string) => void;
  move: PayMove;
  summary: PayYourselfSummary;
  owner: string;
  t: T;
  partner: string;
  account: ReturnType<typeof createVenueAccountApi>;
}) {
  const { api, userId } = useSession();
  const [seen, setSeen] = useState<{ pending?: string; done?: string }>({});
  const withdrawal = usePolled(
    async (signal) => {
      if (!move.venueNonce) return null;
      const read = await account.withdrawal(move.owner ?? owner, move.venueNonce, signal);
      if (read.ok && read.data.value) {
        onVenueRecord(move.venueNonce);
        const at = read.data.asOf;
        const state = read.data.value.status;
        setSeen((before) => ({
          pending: before.pending ?? read.data.value!.requestedAt ?? at,
          done: state === 'done' ? (before.done ?? at) : before.done,
        }));
      }
      return read;
    },
    `payYourself:withdrawal:${move.venueNonce}`,
    READ_EVERY_MS,
  );
  const record: VenueWithdrawal | null = withdrawal.data?.value ?? null;
  const credit = creditFor(summary.credits, record?.txHash);
  const card = usePolled<{ held: ProcedureOutput<typeof BANK_CARDS_PARTNER_HELD> | null }>(
    async (signal) => {
      const cards = await api.call(BANK_CARDS_LIST, { limit: 50 }, { signal });
      if (!cards.ok) return cards;
      const first = cards.data.find((c) => c.assetId === PAY_ASSET && c.status !== 'closed');
      if (!first) return { ok: true as const, data: { held: null } };
      const held = await api.call(BANK_CARDS_PARTNER_HELD, { cardId: first.id, limit: 1 }, { signal });
      return held.ok ? { ok: true as const, data: { held: held.data } } : held;
    },
    `payYourself:card:${userId}`,
    READ_EVERY_MS,
  );
  const venueState = !record
    ? t('stateNotYet')
    : record.status === 'done'
      ? t('stateDone')
      : record.status === 'failed'
        ? t('stateFailed')
        : t('statePending');
  const partnerState = !credit
    ? t('stateNotYet')
    : credit.status === 'available'
      ? t('stateAvailable')
      : credit.held
        ? t('stateHeld')
        : t('statePending');
  const held = card.data?.held ?? null;
  const available = held?.figures?.available ?? null;
  return (
    <div data-testid="pay-tracker" className="lt-stack">
      <h3>{t('trackerTitle')}</h3>
      <dl>
        <dt>{t('trackVenue')}</dt>
        <dd data-track="venue">
          <span data-track-state>{venueState}</span> {displayAmount(move.amount)} USDC{' '}
          {seen.pending ? (
            <span data-track-pending-at>
              {t('statePending')} <At iso={seen.pending} />
            </span>
          ) : null}{' '}
          {seen.done ? (
            <span data-track-done-at>
              {t('stateDone')} <At iso={seen.done} />
            </span>
          ) : null}
        </dd>
        <dt>{t('trackPartner')}</dt>
        <dd data-track="partner">
          <span data-track-state>{partnerState}</span>{' '}
          {credit ? (
            <>
              {displayAmount(credit.amount)} USDC{' '}
              <span data-track-pending-at>
                {t('statePending')} <At iso={credit.seenAt} />
              </span>{' '}
              {credit.availableAt ? (
                <span data-track-available-at>
                  {t('stateAvailable')} <At iso={credit.availableAt} />
                </span>
              ) : (
                <span className="lt-hint">
                  {t('partnerConfirmations', { n: String(credit.confirmations), m: String(credit.required) })}
                </span>
              )}
            </>
          ) : null}
        </dd>
        <dt>{t('trackCard')}</dt>
        <dd data-track="card">
          {card.data === null && !card.failure
            ? t('partReading')
            : held && held.figures
              ? t('cardAvailable', { amount: available !== null ? displayAmount(available) : t('cardNotKnown'), partner })
              : t('cardNone')}
        </dd>
      </dl>
    </div>
  );
}

function Rule({ summary, t, onSaved }: { summary: PayYourselfSummary; t: T; onSaved: () => void }) {
  const { api } = useSession();
  const [weekday, setWeekday] = useState<(typeof WEEKDAYS)[number]>(summary.rule?.weekday ?? 'friday');
  const [cap, setCap] = useState(summary.rule?.cap ?? '');
  const [note, setNote] = useState<string | null>(null);
  const dayId = useId();
  async function save() {
    const saved = await api.call(BANK_PAY_YOURSELF_SET_RULE, { weekday, cap: cap.trim() });
    setNote(saved.ok ? t('ruleSaved') : `${saved.message}${saved.code ? ` (${saved.code})` : ''}`);
    if (saved.ok) onSaved();
  }
  const rule = summary.rule;
  return (
    <div data-testid="pay-rule" className="lt-stack">
      <h3>{t('ruleTitle')}</h3>
      <p data-rule-now>
        {rule
          ? t('ruleNow', { weekday: t(rule.weekday), cap: displayAmount(rule.cap), next: new Date(rule.nextRunAt).toUTCString() })
          : t('ruleNone')}
      </p>
      <div>
        <label htmlFor={dayId}>{t('ruleWeekday')}</label>{' '}
        <select id={dayId} value={weekday} onChange={(e) => setWeekday(e.target.value as (typeof WEEKDAYS)[number])}>
          {WEEKDAYS.map((d) => (
            <option key={d} value={d}>
              {t(d)}
            </option>
          ))}
        </select>
      </div>
      <Field label={t('ruleCap')} inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
      <Button tone="primary" onClick={() => void save()}>
        {t('ruleSave')}
      </Button>
      {note ? <p role="status">{note}</p> : null}
    </div>
  );
}
