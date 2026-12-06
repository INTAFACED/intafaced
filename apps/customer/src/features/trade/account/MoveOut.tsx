import { useMemo, useRef, useState } from 'react';
import { Button, Field } from '@intafaced/ui/lit';
import { BANK_PAY_YOURSELF_SUMMARY } from '@intafaced/contracts/bank-pay-yourself-procedures';
import { sleep as pause } from '@intafaced/contracts/sleep';
import { displayAmount } from '../../../shared/money';
import { useSession } from '../../session';
import { StepUpConfirm } from '../../money';
import {
  APP_CHAIN_ID,
  canonicalAmount,
  createVenueAccountApi,
  toTokenUnits,
  transferCalldata,
  usePolled,
  useWallet,
  type VenueWithdrawal,
} from '../../protocol';
import { draftId, keys, type VenueAccountSummary } from '../venue-api';
import { useVenueActions } from '../venue/VenueKit';
import { moveOutCopy } from './move-out-copy';
import {
  aheadOf,
  dropWithdrawal,
  followWithdrawal,
  keepWithdrawal,
  keptWithdrawalKey,
  moveOutRefusal,
  moveOutWithdrawal,
  parseKeptWithdrawals,
  payoutChainRefusal,
  type KeptWithdrawal,
} from './move-out';

/**
 * The move out of the trading account to spending (J-derivatives-25 #10 #11), two legs, each sent once:
 *
 * 1. A venue withdrawal to the person's own wallet, signed in that wallet after a fresh second factor, under its own
 *    withdrawal key (the venue door keeps one action per key, so asking again is the same withdrawal).
 * 2. Once it has reached the wallet, the wallet's own signed send of what arrived to the person's own pay-in address at
 *    the partner, once per withdrawal: the room keeps the send's hash by the withdrawal's nonce and never sends it again.
 *
 * The withdrawal is asked in the asset the venue's own summary names for its `withdrawable` figure, and kept by its nonce
 * as soon as the venue takes it: what reached the wallet is the venue's paid amount less its network fee where
 * it reports both, else the rise in the wallet's own balance of the pay-in token on its chain since before the signature.
 * When the room's wait ends first, the withdrawal stays on its way, kept, and is followed again from its own "Check again",
 * after a reload too: never dropped. A second move out while one is on its way is kept beside it, each followed
 * to its own send: the wallet's rise counts for the older ones first, so one arrival is never sent on twice.
 *
 * Before anything is signed: the amount is at most what the venue reports can leave (its `withdrawable` figure, its fee
 * and any cross loss already counted), the partner publishes a pay-in on the wallet's chain, and the venue names that
 * same chain as where it pays a withdrawal (a bridge that pays on another chain leaves the money in the wallet
 * there); otherwise it refuses with the figure and nothing is sent. Each leg shows its fee as its source reports it, or "not known", never 0. The
 * partner and the card show the money once the partner credits it, from the partner. INTAFACED holds none of it and the
 * ledger posts nothing. If this crashes after the withdrawal and before the send, the money is in the person's own
 * wallet: theirs, not stranded.
 */

type T = ReturnType<typeof moveOutCopy.useCopy>['t'];
/** The name the room's words give the money; the withdrawal itself names the venue summary's own asset. */
const ASSET = 'USDC';
const READ_EVERY_MS = 2_000;
const FOLLOW_MS = 180_000;
const FOLLOW_EVERY_MS = 1_500;
/** Where the room keeps a withdrawal's forward send, by the venue's nonce: a second press never sends it twice. */
const sentKey = (nonce: string) => `intafaced:trading-move-out:${nonce}`;

type Leg = { at: 'withdrawal'; w: VenueWithdrawal; arrived: string } | { at: 'send'; w: VenueWithdrawal; arrived: string; tx: string };
type Stage =
  | { at: 'idle' }
  | { at: 'review'; amount: string; withdrawalKey: string; asset: string }
  | { at: 'signing'; amount: string; withdrawalKey: string }
  | { at: 'paying'; kept: KeptWithdrawal }
  | { at: 'forwarding'; w: VenueWithdrawal; arrived: string; nonce: string }
  | { at: 'crediting' | 'unconfirmed' | 'done'; w: VenueWithdrawal; arrived: string; tx: string; nonce: string };

function feeText(t: T, fee: { known: true; value: string } | { known: false }, asset: string) {
  return fee.known ? t('fee', { fee: `${displayAmount(fee.value, 2)} ${asset}` }) : t('feeUnknown');
}

/** `balanceOf(owner)` calldata: the ERC-20 selector, then the address left-padded to one word. */
const balanceOfData = (owner: string) => `0x70a08231${owner.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
const word = (answer: string | null): bigint | null => (answer && /^0x[0-9a-fA-F]{1,64}$/.test(answer) ? BigInt(answer) : null);

function readKept(owner: string): KeptWithdrawal[] {
  try {
    return parseKeptWithdrawals(localStorage.getItem(keptWithdrawalKey(owner)));
  } catch {
    return [];
  }
}
function store(owner: string, list: readonly KeptWithdrawal[]): void {
  try {
    if (list.length) localStorage.setItem(keptWithdrawalKey(owner), JSON.stringify(list));
    else localStorage.removeItem(keptWithdrawalKey(owner));
  } catch {
    return;
  }
}
const wasSent = (nonce: string) => {
  try {
    return localStorage.getItem(sentKey(nonce)) !== null;
  } catch {
    return false;
  }
};

export function MoveOut({
  owner,
  venue,
  summary,
  partner,
  onMoved,
}: {
  owner: string;
  venue: { id: string | undefined; name: string; withdrawalChainId: number | null };
  summary: VenueAccountSummary | null;
  partner: string | null;
  onMoved: () => void;
}) {
  const { t } = moveOutCopy.useCopy();
  const { api, userId } = useSession();
  const wallet = useWallet();
  const account = useMemo(() => createVenueAccountApi(api), [api]);
  const { run } = useVenueActions(owner);
  const payYourself = usePolled(
    (signal) => api.call(BANK_PAY_YOURSELF_SUMMARY, undefined, { signal }),
    `move-out:${userId}`,
    READ_EVERY_MS,
  );
  const payIn = payYourself.data?.payIn ?? null;
  const partnerFee = payYourself.data?.partnerFee ?? null;
  const [amount, setAmount] = useState('');
  const [stage, setStage] = useState<Stage>({ at: 'idle' });
  const [kept, setKept] = useState<KeptWithdrawal[]>(() => readKept(owner));
  const listRef = useRef(kept);
  const setList = (next: KeptWithdrawal[]) => {
    listRef.current = next;
    store(owner, next);
    setKept(next);
  };
  const keep = (k: KeptWithdrawal) => setList(keepWithdrawal(listRef.current, k));
  const drop = (nonce: string) => setList(dropWithdrawal(listRef.current, nonce));
  /** Marks a kept withdrawal sent on with what arrived, in its place in the list: a reload then follows it by its send. */
  const sentOn = (nonce: string, arrived: string) => setList(listRef.current.map((k) => (k.nonce === nonce ? { ...k, arrived } : k)));
  const [refusal, setRefusal] = useState<{ body: string; code?: string } | null>(null);
  const draft = useRef(draftId());
  const partnerName = partner ?? t('yourPartner');
  const withdrawable = summary?.withdrawable ?? null;
  const busy = stage.at === 'signing' || stage.at === 'paying' || stage.at === 'forwarding' || stage.at === 'crediting';

  const review = () => {
    setRefusal(null);
    const asked = canonicalAmount(amount);
    const why = moveOutRefusal(asked, withdrawable);
    if (why === 'amount') return setRefusal({ body: t('badAmount') });
    if (why === 'unreported') return setRefusal({ body: t('unreported', { venue: venue.name }) });
    if (why === 'above')
      return setRefusal({
        body: t('above', { venue: venue.name, withdrawable: withdrawable ?? '0', asset: ASSET }),
        code: 'trade.move_out_above_withdrawable',
      });
    if (!payIn || 'unset' in payIn || payIn.chainId !== APP_CHAIN_ID) return setRefusal({ body: t('noPayIn', { partner: partnerName }) });
    if (!summary) return setRefusal({ body: t('unreported', { venue: venue.name }) });
    const chain = payoutChainRefusal(venue.withdrawalChainId, payIn.chainId);
    if (chain === 'undeclared') return setRefusal({ body: t('payoutChainUnknown', { venue: venue.name }) });
    if (chain === 'other')
      return setRefusal({
        body: t('payoutChainOther', {
          venue: venue.name,
          payout: String(venue.withdrawalChainId),
          partner: partnerName,
          payIn: String(payIn.chainId),
          amount: asked!,
          asset: ASSET,
        }),
        code: 'trade.move_out_payout_chain',
      });
    setStage({ at: 'review', amount: asked!, withdrawalKey: keys.withdraw(owner, draft.current), asset: summary.asset });
  };

  /** Leg two: the wallet's own send of what arrived to the person's pay-in at the partner, once per withdrawal. */
  const forward = async (w: VenueWithdrawal, left: string, k: KeptWithdrawal) => {
    if (!payIn || 'unset' in payIn) {
      setStage({ at: 'idle' });
      return setRefusal({ body: t('noPayIn', { partner: partnerName }) });
    }
    const sentBefore = localStorage.getItem(sentKey(k.nonce));
    if (sentBefore) return follow(w, left, sentBefore, k.nonce);
    const units = toTokenUnits(left, payIn.tokenDecimals);
    if (units === null) {
      drop(k.nonce);
      setStage({ at: 'idle' });
      return setRefusal({ body: t('arrivedUnknown', { venue: venue.name }) });
    }
    setStage({ at: 'forwarding', w, arrived: left, nonce: k.nonce });
    const sent = await wallet.sign({ kind: 'transaction', to: payIn.token, data: transferCalldata(payIn.address, units) });
    if (sent.status !== 'sent') {
      setStage({ at: 'idle' });
      return setRefusal({
        body:
          sent.status === 'rejected' ? t('walletRejected') : t('walletFailed', { detail: sent.status === 'failed' ? sent.message : '' }),
      });
    }
    localStorage.setItem(sentKey(k.nonce), sent.hash);
    sentOn(k.nonce, left);
    await follow(w, left, sent.hash, k.nonce);
  };

  /**
   * The partner's credit of the send, followed until the partner reports it available. Done only then: with no such read
   * in the time the room waits (or no read at all), the move reads unconfirmed, naming the send, and can be followed again.
   */
  const follow = async (w: VenueWithdrawal, left: string, tx: string, nonce: string) => {
    setRefusal(null);
    setStage({ at: 'crediting', w, arrived: left, tx, nonce });
    const until = Date.now() + FOLLOW_MS;
    let available = false;
    while (!available && Date.now() < until) {
      const read = await api.call(BANK_PAY_YOURSELF_SUMMARY, undefined);
      const credit = read.ok ? read.data.credits.find((c) => c.txHash.toLowerCase() === tx.toLowerCase()) : undefined;
      available = credit?.status === 'available';
      if (!available) await pause(FOLLOW_EVERY_MS);
    }
    payYourself.reload();
    onMoved();
    if (available) drop(nonce);
    // The withdrawal leg shows the venue's latest record: a payout followed on the chain may have reached the wallet before
    // the venue marked it paid with its transaction.
    const latest = await account.withdrawal(owner, w.nonce);
    const shown = latest.ok && latest.data.value ? latest.data.value : w;
    setStage({ at: available ? 'done' : 'unconfirmed', w: shown, arrived: left, tx, nonce });
  };

  const payInBalance = async (): Promise<bigint | null> =>
    payIn && !('unset' in payIn) ? word(await wallet.call(payIn.token, balanceOfData(owner))) : null;

  const arrive = async (k: KeptWithdrawal) => {
    setRefusal(null);
    setStage({ at: 'paying', kept: k });
    // Already sent on: the wallet's balance no longer shows the arrival, so the move is followed by its send.
    const tx = localStorage.getItem(sentKey(k.nonce));
    if (tx && k.arrived) {
      const read = await account.withdrawal(owner, k.nonce);
      const w = read.ok ? read.data.value : null;
      if (w) return follow(w, k.arrived, tx, k.nonce);
    }
    const { arrival, w } = await followWithdrawal({
      read: async () => {
        const read = await account.withdrawal(owner, k.nonce);
        return read.ok ? read.data.value : null;
      },
      balance: payInBalance,
      before: k.before,
      ahead: aheadOf(listRef.current, k.nonce, wasSent),
      tokenDecimals: payIn && !('unset' in payIn) ? payIn.tokenDecimals : 0,
      pause,
      waitMs: FOLLOW_MS,
      everyMs: FOLLOW_EVERY_MS,
    });
    if (arrival.at === 'arrived' && w) return forward(w, arrival.amount, k);
    if (arrival.at === 'waiting') return setStage({ at: 'idle' });
    drop(k.nonce);
    setStage({ at: 'idle' });
    setRefusal({
      body: arrival.at === 'failed' ? t('withdrawalFailed', { venue: venue.name }) : t('arrivedUnknown', { venue: venue.name }),
    });
  };

  /** Leg one, after the fresh second factor: the wallet signs the venue withdrawal to itself; the venue's payout is followed. */
  const withdraw = async (stepUpApprovalId: string | null) => {
    if (stage.at !== 'review') return;
    const { amount: asked, withdrawalKey, asset } = stage;
    setStage({ at: 'signing', amount: asked, withdrawalKey });
    const before = await payInBalance();
    const answer = await run(moveOutWithdrawal(asset, asked, owner, withdrawalKey).intent, {
      stepUpApprovalId,
      ...(venue.id ? { venueId: venue.id } : {}),
    });
    const nonce = answer.kind === 'outcome' && answer.outcome.accepted ? answer.nonce : answer.kind === 'unknown' ? answer.nonce : null;
    if (!nonce) {
      setStage({ at: 'idle' });
      if (answer.kind === 'refused') return setRefusal({ body: answer.message, ...(answer.code ? { code: answer.code } : {}) });
      if (answer.kind === 'outcome') return setRefusal({ body: t('venueRefused', { venue: venue.name }) });
      return setRefusal({ body: answer.kind === 'rejected' ? t('walletRejected') : t('notSent') });
    }
    // A new move after this one is a new withdrawal, under a new key; this one is kept by its nonce until it is done.
    draft.current = draftId();
    keep({ nonce, amount: asked, before: before === null ? null : before.toString() });
    onMoved();
    await arrive(listRef.current.find((k) => k.nonce === nonce)!);
  };

  const following = stage.at === 'paying' ? stage.kept.nonce : 'nonce' in stage ? stage.nonce : null;
  const onItsWay = kept.filter((k) => k.nonce !== following);
  const legs: Leg | null =
    stage.at === 'forwarding'
      ? { at: 'withdrawal', w: stage.w, arrived: stage.arrived }
      : stage.at === 'crediting' || stage.at === 'unconfirmed' || stage.at === 'done'
        ? { at: 'send', w: stage.w, arrived: stage.arrived, tx: stage.tx }
        : null;
  return (
    <section className="lt-stack" aria-label={t('title')} data-testid="move-out">
      <h2>{t('title')}</h2>
      <p className="lt-hint">{t('lead')}</p>
      <p data-testid="move-out-withdrawable" data-value={withdrawable ?? ''}>
        {withdrawable === null
          ? t('withdrawableUnknown', { venue: venue.name })
          : t('withdrawable', { venue: venue.name, amount: withdrawable, asset: ASSET })}
      </p>
      {stage.at === 'idle' || stage.at === 'done' || stage.at === 'unconfirmed' ? (
        <div className="lt-actions">
          <Field
            label={t('amount', { asset: ASSET })}
            name="move-out-amount"
            inputMode="decimal"
            autoComplete="off"
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
          <Button onClick={review}>{t('review')}</Button>
        </div>
      ) : null}
      {stage.at === 'review' ? (
        <div data-testid="move-out-review" className="lt-stack">
          <ol>
            <li data-leg="withdrawal">
              {t('legWithdrawal', { venue: venue.name, amount: displayAmount(stage.amount, 2), asset: ASSET, wallet: owner })}
            </li>
            <li data-leg="send">{t('legSend', { partner: partnerName, asset: ASSET })}</li>
          </ol>
          <StepUpConfirm
            key={stage.withdrawalKey}
            request={() => ({
              scope: 'trade.step_up.venue.withdraw',
              purpose: 'venue.withdraw',
              target: stage.withdrawalKey,
              amount: stage.amount,
              fields: moveOutWithdrawal(stage.asset, stage.amount, owner, stage.withdrawalKey).stepUpFields,
            })}
            words={{
              why: t('stepUpWhy'),
              code: t('stepUpCode'),
              codeHint: t('stepUpCodeHint'),
              codeShort: t('stepUpCodeShort'),
              noFactor: t('stepUpNoFactor'),
              sendWithout: t('stepUpSendWithout'),
            }}
            disabled={busy}
            onApproved={(id) => void withdraw(id)}
          />
        </div>
      ) : null}
      {stage.at === 'signing' ? <p role="status">{t('signing')}</p> : null}
      {stage.at === 'paying' ? <p role="status">{t('paying', { venue: venue.name })}</p> : null}
      {onItsWay.map((k) => (
        <div key={k.nonce} role="status" className="lt-stack" data-testid="move-out-on-its-way" data-nonce={k.nonce}>
          <p>{t('withdrawalPending', { venue: venue.name, amount: displayAmount(k.amount, 2), asset: ASSET })}</p>
          <Button tone="secondary" disabled={busy} onClick={() => void arrive(k)}>
            {t('checkAgain')}
          </Button>
        </div>
      ))}
      {stage.at === 'forwarding' ? <p role="status">{t('forwarding', { partner: partnerName })}</p> : null}
      {stage.at === 'crediting' ? <p role="status">{t('crediting', { partner: partnerName })}</p> : null}
      {stage.at === 'unconfirmed' ? (
        <div role="status" className="lt-stack" data-testid="move-out-unconfirmed">
          <p>{t('unconfirmed', { partner: partnerName, tx: stage.tx })}</p>
          <Button tone="secondary" onClick={() => void follow(stage.w, stage.arrived, stage.tx, stage.nonce)}>
            {t('followAgain', { partner: partnerName })}
          </Button>
        </div>
      ) : null}
      {stage.at === 'done' ? (
        <p role="status" data-testid="move-out-done">
          {t('done', { partner: partnerName })}
        </p>
      ) : null}
      {legs ? (
        <ol data-testid="move-out-legs">
          <li data-leg="withdrawal" data-nonce={legs.w.nonce}>
            {t('legWithdrawal', { venue: venue.name, amount: displayAmount(legs.w.amount, 2), asset: legs.w.asset, wallet: owner })}{' '}
            <span data-tx={legs.w.txHash ?? ''}>{legs.w.txHash ?? null}</span> <span data-fee>{feeText(t, legs.w.fee, legs.w.asset)}</span>{' '}
            <span data-network-fee>
              {legs.w.networkFee.known
                ? t('networkFee', { fee: `${displayAmount(legs.w.networkFee.value, 2)} ${legs.w.asset}` })
                : t('networkFeeUnknown')}
            </span>
          </li>
          {legs.at === 'send' ? (
            <li data-leg="send">
              {t('legSent', { amount: displayAmount(legs.arrived, 2), asset: legs.w.asset, partner: partnerName })}{' '}
              <span data-tx={legs.tx}>{legs.tx}</span>{' '}
              <span data-fee>
                {partnerFee === null ? t('feeUnknown') : t('fee', { fee: `${displayAmount(partnerFee, 2)} ${legs.w.asset}` })}
              </span>
            </li>
          ) : null}
        </ol>
      ) : null}
      {refusal ? (
        <div role="alert" className="lt-refusal" data-testid="move-out-refusal">
          <strong>{t('refusedTitle')}</strong> <span data-refusal-body>{refusal.body}</span>{' '}
          {refusal.code ? <code>{refusal.code}</code> : null}
        </div>
      ) : null}
    </section>
  );
}
