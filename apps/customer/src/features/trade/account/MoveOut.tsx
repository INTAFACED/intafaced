import { coinName } from '@intafaced/contracts/coin-name';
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
  WITHDRAWAL_FOLLOW_EVERY_MS,
  WITHDRAWAL_FOLLOW_MS,
  type VenueWithdrawal,
} from '../../protocol';
import { draftId, keys, type VenueAccountSummary, type VenueWithdrawalAsset } from '../venue-api';
import { useVenueActions } from '../venue/VenueKit';
import { moveOutCopy } from './move-out-copy';
import {
  dropWithdrawal,
  followWithdrawal,
  keepWithdrawal,
  keptWithdrawalKey,
  moveOutRefusal,
  moveOutWithdrawal,
  parseKeptWithdrawals,
  paidToWallet,
  payoutChainRefusal,
  type KeptWithdrawal,
} from './move-out';
import { RefusalReference } from '../../../shared/refusal-reference';
import { usePractice } from '../../../shared/practice';

type T = ReturnType<typeof moveOutCopy.useCopy>['t'];
const ASSET = 'USDC';
const READ_EVERY_MS = 2_000;
const FOLLOW_MS = 180_000;
const FOLLOW_EVERY_MS = 1_500;
const sentKey = (nonce: string) => `intafaced:trading-move-out:${nonce}`;

type Leg = { at: 'withdrawal'; w: VenueWithdrawal; arrived: string } | { at: 'send'; w: VenueWithdrawal; arrived: string; tx: string };
type Stage =
  | { at: 'idle' }
  | { at: 'review'; amount: string; withdrawalKey: string; asset: VenueWithdrawalAsset }
  | { at: 'signing'; amount: string; withdrawalKey: string }
  | { at: 'paying'; kept: KeptWithdrawal }
  | { at: 'forwarding'; w: VenueWithdrawal; arrived: string; nonce: string }
  | { at: 'crediting' | 'unconfirmed' | 'done'; w: VenueWithdrawal; arrived: string; tx: string; nonce: string };

function feeText(t: T, fee: { known: true; value: string } | { known: false }, asset: string) {
  return fee.known ? t('fee', { fee: `${displayAmount(fee.value, 2)} ${asset}` }) : t('feeUnknown');
}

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
  const practice = usePractice();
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
    const latest = await account.withdrawal(owner, w.nonce);
    const shown = latest.ok && latest.data.value ? latest.data.value : w;
    setStage({ at: available ? 'done' : 'unconfirmed', w: shown, arrived: left, tx, nonce });
  };

  const paidByPayout = async (txHash: string): Promise<bigint | null> =>
    payIn && !('unset' in payIn) ? paidToWallet(await wallet.receipt(txHash), payIn.token, owner) : null;

  const arrive = async (k: KeptWithdrawal) => {
    setRefusal(null);
    setStage({ at: 'paying', kept: k });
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
      paid: paidByPayout,
      tokenDecimals: payIn && !('unset' in payIn) ? payIn.tokenDecimals : 0,
      pause,
      waitMs: WITHDRAWAL_FOLLOW_MS,
      everyMs: WITHDRAWAL_FOLLOW_EVERY_MS,
    });
    if (arrival.at === 'arrived' && w) return forward(w, arrival.amount, k);
    if (arrival.at === 'waiting') return setStage({ at: 'idle' });
    drop(k.nonce);
    setStage({ at: 'idle' });
    setRefusal({
      body: arrival.at === 'failed' ? t('withdrawalFailed', { venue: venue.name }) : t('arrivedUnknown', { venue: venue.name }),
    });
  };

  const withdraw = async (stepUpApprovalId: string) => {
    if (stage.at !== 'review') return;
    const { amount: asked, withdrawalKey, asset } = stage;
    setStage({ at: 'signing', amount: asked, withdrawalKey });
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
    draft.current = draftId();
    keep({ nonce, amount: asked });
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
  if (practice) return null;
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
            {t('legWithdrawal', {
              venue: venue.name,
              amount: displayAmount(legs.w.amount, 2),
              asset: coinName(legs.w.asset),
              wallet: owner,
            })}{' '}
            <span data-tx={legs.w.txHash ?? ''}>{legs.w.txHash ?? null}</span>{' '}
            <span data-fee>{feeText(t, legs.w.fee, coinName(legs.w.asset))}</span>{' '}
            <span data-network-fee>
              {legs.w.networkFee.known
                ? t('networkFee', { fee: `${displayAmount(legs.w.networkFee.value, 2)} ${coinName(legs.w.asset)}` })
                : t('networkFeeUnknown')}
            </span>
          </li>
          {legs.at === 'send' ? (
            <li data-leg="send">
              {t('legSent', { amount: displayAmount(legs.arrived, 2), asset: coinName(legs.w.asset), partner: partnerName })}{' '}
              <span data-tx={legs.tx}>{legs.tx}</span>{' '}
              <span data-fee>
                {partnerFee === null ? t('feeUnknown') : t('fee', { fee: `${displayAmount(partnerFee, 2)} ${coinName(legs.w.asset)}` })}
              </span>
            </li>
          ) : null}
        </ol>
      ) : null}
      {refusal ? (
        <div role="alert" className="lt-refusal" data-testid="move-out-refusal">
          <strong>{t('refusedTitle')}</strong> <span data-refusal-body>{refusal.body}</span>{' '}
          {refusal.code ? <RefusalReference code={refusal.code} /> : null}
        </div>
      ) : null}
    </section>
  );
}
