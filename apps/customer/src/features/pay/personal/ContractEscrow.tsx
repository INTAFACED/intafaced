import { useMemo, useState, type ReactNode } from 'react';
import { decodeEventLog, parseAbi } from 'viem';
import { Button, Radio } from '@intafaced/ui/lit';
import { Dialog } from '@intafaced/ui/lit/templates';
import type { ProtocolEscrowBuildInput, ProtocolEscrowDeal } from '@intafaced/contracts/protocol-escrow';
import { useNow, useWhenSet } from '../../../shared/outside';
import { useResource } from '../../../shared/resource';
import { useApi } from '../../session';
import { createProtocolApi, shortAddress, useWallet, waitMined, WalletProvider, type SequenceResult } from '../../protocol';
import { PayDetails, PayTime } from '../volt/parts';
import { uiCopy } from '../../../shared/ui-copy';
import { payCopy } from '../copy';
import type { PersonalPayApi } from '../pay-api';
import type { ContractEscrowOffer, Offer, Trade } from '../schemas';
import { contractEscrowCopy } from './contract-escrow-copy';
import { contractFigure } from './contract-escrow-units';
import { attachPendingLock, DEAL_MINED_TIMEOUT_MS, pendingLocks, type PendingLock } from './contract-escrow-lock';
import { orderBehindDeal, paymentWindowPassed, sameContract } from './contract-escrow-state';
import { useWindowText } from './Settlement';

export type EscrowChoice = { kind: 'ledger' } | { kind: 'contract'; buyerWallet: string };

/** The order's own judge is in the call the wallet signs: coins locked under any other judge would be refused by the order. */
const namesJudge = (data: string, judge: string | null) => judge !== null && data.toLowerCase().includes(judge.slice(2).toLowerCase());

const DEAL_OPENED = parseAbi([
  'event DealOpened(uint256 indexed dealId, address indexed seller, address indexed buyer, address token, uint128 amount, address arbiter, uint32 paymentWindow, bytes32 orderRef)',
]);

export function useContractEscrowChoice(pay: PersonalPayApi, offer: Offer, buyerTakes: boolean) {
  const { t } = contractEscrowCopy.useCopy();
  const wallet = useWallet();
  const escrow = useResource((signal) => pay.contractEscrow(offer.asset, signal), `pay:contract-escrow:${offer.asset}`);
  const [picked, setKind] = useState<'ledger' | 'contract' | null>(null);
  const status = escrow.resource;
  const terms: ContractEscrowOffer | null = status.status === 'ready' ? status.data : null;
  const ledgerOff = terms !== null && !terms.ledgerEscrow.available;
  const address = wallet.status === 'connected' && wallet.guard?.ok ? wallet.address : null;
  const blocked = !buyerTakes
    ? t('escrowContractBuyerOnly')
    : status.status === 'loading'
      ? t('escrowContractChecking')
      : status.status === 'failed'
        ? t('escrowContractUnread', { reason: status.failure.message || status.failure.code || '' })
        : terms && !terms.available
          ? t('escrowContractUnavailable', { reason: terms.reason ?? terms.blocker ?? '' })
          : null;
  const kind = picked ?? (ledgerOff && !blocked ? 'contract' : 'ledger');
  const choice: EscrowChoice = kind === 'contract' && !blocked && address ? { kind: 'contract', buyerWallet: address } : { kind: 'ledger' };
  return { wallet, kind, setKind, terms, address, blocked, ledgerOff, choice };
}

export type ContractEscrowChoiceState = ReturnType<typeof useContractEscrowChoice>;

const judgeRow = (label: string, judge: string): [string, ReactNode] => [
  label,
  <span className="lt-wrap" data-testid="escrow-judge">
    {judge}
  </span>,
];

export function ContractEscrowChoice({ state }: { state: ContractEscrowChoiceState }) {
  const { t } = contractEscrowCopy.useCopy();
  const { wallet, kind, setKind, terms, address, blocked, ledgerOff } = state;
  const network = terms?.network?.label ?? '';
  return (
    <fieldset className="lt-field" data-testid="take-escrow-type">
      <legend>{t('escrowType')}</legend>
      <p className="lt-hint">{t('escrowChosenAtOrder')}</p>
      <Radio name="escrow-type" checked={kind === 'ledger' && !ledgerOff} disabled={ledgerOff} onSelect={() => setKind('ledger')}>
        <span>{t('escrowLedger')}</span> <small className="lt-hint">{t('escrowLedgerHint')}</small>
      </Radio>
      {ledgerOff ? (
        <small className="lt-hint" data-testid="take-escrow-ledger-blocker" role="note">
          {t('escrowLedgerOff')}
        </small>
      ) : null}
      <Radio name="escrow-type" checked={kind === 'contract'} disabled={blocked !== null} onSelect={() => setKind('contract')}>
        <span>{t('escrowContract')}</span> <small className="lt-hint">{network ? t('escrowContractHint', { network }) : null}</small>
      </Radio>
      {kind === 'contract' && !blocked ? (
        <p className="lt-hint" data-testid="take-escrow-contract-rules">
          {t('escrowContractRules')}
        </p>
      ) : null}
      {blocked ? (
        <small className="lt-hint" data-testid="take-escrow-contract-blocker" role="note">
          {blocked}
        </small>
      ) : null}
      {terms ? (
        <PayDetails
          values={[
            [
              t('network'),
              <span data-testid="take-escrow-networks">
                {network} · {t('networkMainnet')}: <span data-testid="take-escrow-mainnet">{t('mainnetOff')}</span>
              </span>,
            ],
            ...(kind === 'contract' && !blocked && terms.network ? [judgeRow(t('supportJudge'), terms.network.judge)] : []),
          ]}
        />
      ) : null}
      {kind === 'contract' && !blocked ? (
        address ? (
          <p className="lt-hint" data-testid="take-escrow-wallet">
            {t('escrowWallet', { address })}
          </p>
        ) : (
          <div className="lt-stack">
            <p className="lt-hint">{t('escrowConnect')}</p>
            {wallet.wallets.length === 0 ? (
              <p className="lt-hint">{t('escrowNoWallet')}</p>
            ) : (
              wallet.wallets.map((entry) => (
                <Button
                  key={entry.info.uuid}
                  type="button"
                  tone="secondary"
                  disabled={wallet.status === 'connecting'}
                  onClick={() => void wallet.connect(entry)}
                >
                  {t('escrowConnectButton', { name: entry.info.name })}
                </Button>
              ))
            )}
            {wallet.guard && !wallet.guard.ok ? (
              <Button type="button" tone="secondary" onClick={() => void wallet.switchNetwork()}>
                {t('escrowSwitchNetwork')}
              </Button>
            ) : null}
          </div>
        )
      ) : null}
    </fieldset>
  );
}

export interface MarkPaidReview {
  title: string;
  description: string;
  review: ReactNode;
  ready: boolean;
  notReadyReason: string;
  onOpen: () => void;
}

type PanelProps = { pay: PersonalPayApi; trade: Trade; userId: string | null; reload: () => void; markPaid: MarkPaidReview };

export function ContractEscrowPanel(props: PanelProps) {
  return (
    <WalletProvider>
      <ContractEscrowInner {...props} />
    </WalletProvider>
  );
}

const STATE_KEY = {
  open: 'stateOpen',
  locked: 'stateLocked',
  paid: 'statePaid',
  disputed: 'stateDisputed',
  released: 'stateReleased',
  refunded: 'stateRefunded',
} as const;

function ContractEscrowInner({ pay, trade, userId, reload, markPaid }: PanelProps) {
  const { t } = contractEscrowCopy.useCopy();
  const windowText = useWindowText();
  const transport = useApi();
  const protocol = useMemo(() => createProtocolApi(transport), [transport]);
  const wallet = useWallet();
  const terms = trade.contract!;
  const offer = useResource((signal) => pay.contractEscrow(trade.asset, signal), `pay:contract-escrow:${trade.asset}`);
  const dealId = terms.dealId;
  const deal = useResource(
    (signal) =>
      dealId
        ? protocol.escrowDeal(dealId, signal)
        : Promise.resolve({ ok: false as const, reason: 'not_supported' as const, code: 'p2p.deal_not_attached', message: '' }),
    `pay:contract-deal:${trade.id}:${dealId}:${trade.status}`,
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pendingLock, setPendingLock] = useState<PendingLock | null>(() => pendingLocks.read(trade.id));
  const seller = userId === trade.sellerId;
  const buyer = userId === trade.buyerId;
  const network = offer.resource.status === 'ready' ? (offer.resource.data.network?.label ?? '') : '';
  const escrowAddress = offer.resource.status === 'ready' ? (offer.resource.data.network?.escrow ?? null) : null;
  const readDeal: ProtocolEscrowDeal | null = deal.resource.status === 'ready' ? deal.resource.data : null;
  const otherContract =
    terms.escrow === null ||
    (escrowAddress !== null && !sameContract(escrowAddress, terms.escrow)) ||
    (readDeal !== null && !sameContract(readDeal.escrow, terms.escrow));
  const chainDeal = otherContract ? null : readDeal;
  const elsewhereDeal = dealId ?? pendingLock?.dealId ?? null;
  const connected = wallet.status === 'connected' && wallet.guard?.ok ? wallet.address : null;
  const figure = (units: string) => contractFigure(units, trade);
  const heldText = (units: string) => {
    const amount = figure(units);
    return amount === null ? t('dealHeldUnits', { units }) : t('dealHeldValue', { amount, asset: trade.asset });
  };
  const lockAfterVoid = seller && trade.status === 'cancelled' && trade.resolution === 'voided' && !dealId && pendingLock !== null;
  const state = chainDeal?.state ?? null;
  const held = state === 'locked' || state === 'paid' || state === 'disputed';
  const heldAfterCancel = trade.status === 'cancelled' && held;
  const approveAmount = figure(terms.units);

  const failed = (result: SequenceResult): string | null =>
    result.status === 'sent' ? null : result.status === 'rejected' ? 'rejected in the wallet' : result.message;

  const send = async (
    title: string,
    steps: Array<{ label: string; input: ProtocolEscrowBuildInput }>,
  ): Promise<SequenceResult | string> => {
    if (terms.escrow === null) return t('contractChanged');
    const built = [];
    for (const step of steps) {
      const call = await protocol.escrowBuild(step.input);
      if (!call.ok) return call.message || call.code || 'the call could not be built';
      if (step.input.action !== 'approve' && !sameContract(call.data.to, terms.escrow)) return t('contractChanged');
      if (step.input.action === 'open' && !namesJudge(call.data.data, terms.judge)) return t('contractChanged');
      built.push({ label: step.label, request: { kind: 'transaction' as const, to: call.data.to, data: call.data.data } });
    }
    return wallet.sendSequence({ title, steps: built, facts: [{ label: t('fact'), value: terms.escrow }] });
  };

  const act = async (work: () => Promise<string | { notice: string } | null>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    let moved = false;
    try {
      const why = await work();
      moved = why === null;
      if (typeof why === 'string') setProblem(t('failed', { reason: why }));
      else if (why) setProblem(why.notice);
    } finally {
      setBusy(false);
      deal.reload();
      if (moved) reload();
    }
  };

  const attachLock = async (lock: PendingLock): Promise<string | { notice: string } | null> => {
    const outcome = await attachPendingLock(trade.id, lock, {
      readReceipt: wallet.receipt,
      readState: async () => {
        const read = await protocol.escrowDeal(lock.dealId);
        return read.ok && sameContract(read.data.escrow, terms.escrow) ? read.data.state : null;
      },
      attach: () => pay.attachContractDeal(trade.id, lock.dealId),
    });
    setPendingLock(pendingLocks.read(trade.id));
    if (outcome.kind === 'open')
      return trade.status === 'created' ? lockDeal(lock.dealId, 'again') : { notice: t('nothingLocked', { dealId: lock.dealId }) };
    if (outcome.kind === 'pending') return { notice: t('lockPending', { dealId: lock.dealId }) };
    if (outcome.kind === 'reverted') return { notice: t('lockReverted', { dealId: lock.dealId }) };
    return outcome.kind === 'refused' ? { notice: t('attachRefused', { dealId: lock.dealId, reason: outcome.message }) } : null;
  };

  const keepLock = (lock: PendingLock): boolean => {
    setPendingLock(lock);
    return pendingLocks.write(trade.id, lock);
  };

  const stillFunding = async (): Promise<{ go: true } | { go: false; why: string | { notice: string } | null }> => {
    const current = await pay.trade(trade.id);
    if (!current.ok) return { go: false, why: current.message || current.code || '' };
    return current.data.status === 'created' ? { go: true } : { go: false, why: null };
  };

  const approval = {
    label: approveAmount === null ? t('fundApproveUnits', { units: terms.units }) : t('fundApprove', { amount: approveAmount }),
    input: { action: 'approve' as const, token: terms.token, amount: terms.units },
  };

  const approveAgain = async (): Promise<string | { notice: string } | null> => {
    const approved = await send(t('fundLockSteps'), [approval]);
    if (typeof approved === 'string') return approved;
    const why = failed(approved);
    if (why || approved.status !== 'sent') return why;
    const mined = await waitMined(wallet.receipt, approved.hashes[0]!, DEAL_MINED_TIMEOUT_MS);
    if (mined.status === 'reverted') return { notice: t('callReverted', { step: approval.label }) };
    return mined.status === 'timeout' ? { notice: t('callPending', { step: approval.label }) } : null;
  };

  const lockDeal = async (id: string, attempt: 'first' | 'again'): Promise<string | { notice: string } | null> => {
    const kept = pendingLocks.read(trade.id);
    if (kept && kept.dealId !== id) {
      setPendingLock(kept);
      return { notice: t('otherDealKept', { dealId: kept.dealId }) };
    }
    if (!keepLock({ dealId: id, lockHash: null })) return { notice: t('lockNotKept', { dealId: id }) };
    if (attempt === 'again') {
      const why = await approveAgain();
      if (why !== null) return why;
    }
    const funding = await stillFunding();
    if (!funding.go) return funding.why;
    const locked = await send(t('fundLockSteps'), [{ label: t('fundLock', { dealId: id }), input: { action: 'lock', dealId: id } }]);
    if (typeof locked === 'string') return locked;
    const why = failed(locked);
    if (why || locked.status !== 'sent') return why;
    const lock = { dealId: id, lockHash: locked.hashes[0]! };
    keepLock(lock);
    return attachLock(lock);
  };

  const sync = async () => {
    const synced = await pay.syncContractDeal(trade.id);
    return synced.ok ? null : { notice: t('syncFailed', { reason: synced.message || synced.code || '' }) };
  };

  const fund = () =>
    act(async () => {
      const paymentWindowSeconds = terms.paymentWindowSeconds;
      if (paymentWindowSeconds === null || terms.judge === null) return { notice: t('fundOldTerms') };
      const kept = pendingLocks.read(trade.id);
      if (kept) {
        setPendingLock(kept);
        return { notice: t('otherDealKept', { dealId: kept.dealId }) };
      }
      const funding = await stillFunding();
      if (!funding.go) return funding.why;
      const opened = await send(t('fundSteps'), [
        approval,
        {
          label: t('fundOpen'),
          input: {
            action: 'open',
            buyer: terms.buyerWallet,
            token: terms.token,
            amount: terms.units,
            paymentWindowSeconds,
            orderId: trade.id,
          },
        },
      ]);
      if (typeof opened === 'string') return opened;
      const why = failed(opened);
      if (why || opened.status !== 'sent') return why;
      const openHash = opened.hashes[opened.hashes.length - 1]!;
      const opening = await waitMined(wallet.receipt, openHash, DEAL_MINED_TIMEOUT_MS);
      if (opening.status === 'reverted') return { notice: t('openReverted') };
      if (opening.status === 'timeout') return { notice: t('openPending') };
      let newDeal: string | null = null;
      for (const log of opening.logs) {
        if (!sameContract(log.address, terms.escrow)) continue;
        try {
          const decoded = decodeEventLog({ abi: DEAL_OPENED, topics: log.topics as [`0x${string}`], data: log.data as `0x${string}` });
          if (decoded.args) newDeal = decoded.args.dealId.toString();
        } catch {}
      }
      if (!newDeal) return t('noDealId');
      return lockDeal(newDeal, 'first');
    });

  const onDeal = (action: 'markPaid' | 'release' | 'refund' | 'returnToSeller' | 'dispute', label: string) =>
    act(async () => {
      if (!dealId) return t('dealWaiting');
      const sent = await send(label, [{ label, input: { action, dealId } }]);
      if (typeof sent === 'string') return sent;
      const why = failed(sent);
      if (why || sent.status !== 'sent') return why;
      const mined = await waitMined(wallet.receipt, sent.hashes[0]!, DEAL_MINED_TIMEOUT_MS);
      if (mined.status === 'reverted') return { notice: t('callReverted', { step: label }) };
      if (mined.status === 'timeout') return { notice: t('callPending', { step: label }) };
      return sync();
    });

  const behind = (seller || buyer) && state !== null && orderBehindDeal(trade.status, state);
  const followDeal = async () => {
    const synced = await pay.syncContractDeal(trade.id);
    if (!synced.ok) setProblem(t('syncFailed', { reason: synced.message || synced.code || '' }));
    else if (synced.data.status !== trade.status) reload();
  };
  useWhenSet(behind && !busy ? `${trade.id}:${trade.status}:${state}` : null, () => void followDeal());

  const stateText = state ? t(STATE_KEY[state]) : null;
  const ownWallet = seller ? terms.sellerWallet : buyer ? terms.buyerWallet : null;
  const wrongWallet = connected && ownWallet && connected.toLowerCase() !== ownWallet.toLowerCase() ? ownWallet : null;
  const now = useNow(state === 'locked' ? 5_000 : null);
  const windowPassed = chainDeal !== null && paymentWindowPassed(chainDeal, now);
  const awaitsMark = buyer && trade.status === 'escrowed' && state === 'locked';
  const doNotPay = buyer && trade.status === 'escrowed' && (otherContract || state === 'refunded' || deal.resource.status === 'failed');

  return (
    <section className="lt-stack" data-testid="order-contract-escrow" aria-label={t('orderEscrow')}>
      <PayDetails
        values={[
          [
            t('orderEscrow'),
            <span data-testid="order-escrow-kind">
              {t('orderEscrowContract', { network })} · {t('orderTestLabel')}
            </span>,
          ],
          [
            t('network'),
            <span data-testid="order-escrow-networks">
              {network} · {t('networkMainnet')}: <span data-testid="order-escrow-mainnet">{t('mainnetOff')}</span>
            </span>,
          ],
          ...(terms.judge ? [judgeRow(t('supportJudge'), terms.judge)] : []),
          [t('dealId'), <span data-testid="order-deal-id">{dealId ? `#${dealId}` : t('dealWaiting')}</span>],
          ...(stateText ? ([[t('dealState'), <span data-testid="order-deal-state">{stateText}</span>]] as [string, ReactNode][]) : []),
          ...(chainDeal
            ? ([[t('dealHeld'), <span data-testid="order-deal-held">{heldText(chainDeal.held)}</span>]] as [string, ReactNode][])
            : []),
          [t('ledgerHeld'), <span data-testid="order-ledger-held">{t('ledgerHeldNone')}</span>],
          ...(state === 'locked' && chainDeal?.paymentDeadline
            ? ([
                [
                  t('paymentDeadline'),
                  <span data-testid="order-payment-deadline">
                    <PayTime value={new Date(chainDeal.paymentDeadline * 1000).toISOString()} />
                  </span>,
                ],
              ] as [string, ReactNode][])
            : []),
        ]}
      />
      {otherContract && trade.status !== 'released' && (elsewhereDeal || trade.status !== 'cancelled') ? (
        <p role="alert" className="lt-wrap" data-testid="order-contract-elsewhere">
          {!elsewhereDeal
            ? t('fundOldTerms')
            : terms.escrow === null
              ? t('otherContractUnnamed', { dealId: elsewhereDeal })
              : t('otherContract', { dealId: elsewhereDeal, address: terms.escrow })}
        </p>
      ) : null}
      {doNotPay ? (
        <p role="alert" data-testid="order-contract-do-not-pay">
          {t(state === 'refunded' ? 'doNotPayRefunded' : 'doNotPayUnread')}
        </p>
      ) : null}
      {deal.resource.status === 'failed' && dealId && !otherContract ? (
        <p role="alert">{t('dealUnread', { reason: deal.resource.failure.message || deal.resource.failure.code || '' })}</p>
      ) : null}
      {seller && trade.status === 'fiat_sent' ? (
        <p className="lt-hint" data-testid="order-contract-seller-paid">
          {t('sellerPaid')}
        </p>
      ) : null}
      {awaitsMark ? (
        <p className="lt-hint" role={windowPassed ? 'alert' : undefined} data-testid="order-contract-pay-by">
          {t(windowPassed ? 'payTooLate' : 'payBefore')}
        </p>
      ) : null}
      {awaitsMark ? <p className="lt-hint">{t('markPaidFee')}</p> : null}
      {awaitsMark && !connected ? <p className="lt-hint">{t('markPaidConnect', { address: shortAddress(terms.buyerWallet) })}</p> : null}
      {seller && trade.status === 'created' && !dealId && !otherContract && terms.paymentWindowSeconds !== null && terms.judge !== null ? (
        <p className="lt-hint" data-testid="order-contract-fund-rules">
          {t('fundRules', { window: windowText(terms.paymentWindowSeconds) })}
        </p>
      ) : null}
      {seller && state === 'locked' && !windowPassed ? (
        <p className="lt-hint" data-testid="order-contract-refund-waits">
          {t('refundWaits')}
        </p>
      ) : null}
      {heldAfterCancel ? (
        <p role="alert" data-testid="order-contract-stranded">
          {t(seller ? 'strandedSeller' : 'strandedBuyer', { dealId: dealId! })}
        </p>
      ) : null}
      {!otherContract &&
      (((seller || buyer) && !['released', 'cancelled'].includes(trade.status)) ||
        ((seller || buyer) && heldAfterCancel) ||
        lockAfterVoid) ? (
        wallet.status === 'connected' && wallet.guard && !wallet.guard.ok ? (
          <div className="lt-stack" data-testid="order-contract-network">
            <p role="alert">
              {t('wrongNetwork', { network })} {t('mainnetOff')}
            </p>
            <Button type="button" tone="secondary" onClick={() => void wallet.switchNetwork()}>
              {t('escrowSwitchNetwork')}
            </Button>
          </div>
        ) : !connected ? (
          <div className="lt-stack">
            {wallet.wallets.map((entry) => (
              <Button
                key={entry.info.uuid}
                tone="secondary"
                disabled={wallet.status === 'connecting'}
                onClick={() => void wallet.connect(entry)}
              >
                {t('escrowConnectButton', { name: entry.info.name })}
              </Button>
            ))}
            {wallet.wallets.length === 0 ? <p className="lt-hint">{t('escrowNoWallet')}</p> : null}
          </div>
        ) : wrongWallet ? (
          <p role="alert">{t(seller ? 'wrongWallet' : 'wrongBuyerWallet', { address: shortAddress(wrongWallet) })}</p>
        ) : (
          <div className="lt-actions" data-testid="order-contract-actions">
            {seller && (trade.status === 'created' || lockAfterVoid) && !dealId && pendingLock ? (
              <Button tone="primary" disabled={busy} onClick={() => void act(() => attachLock(pendingLock))}>
                {busy ? t('busy') : t(pendingLock.lockHash === null ? 'continueLock' : 'attachLock', { dealId: pendingLock.dealId })}
              </Button>
            ) : seller && trade.status === 'created' ? (
              <Button tone="primary" disabled={busy} onClick={() => void fund()}>
                {busy ? t('busy') : t('fund')}
              </Button>
            ) : null}
            {awaitsMark ? (
              <MarkPaidOnContract
                {...markPaid}
                busy={busy}
                onConfirm={() => void onDeal('markPaid', t('markPaidStep', { dealId: dealId! }))}
              />
            ) : null}
            {seller && (state === 'paid' || state === 'disputed') ? (
              <Button tone="primary" disabled={busy} onClick={() => void onDeal('release', t('releaseStep', { dealId: dealId! }))}>
                {t('release')}
              </Button>
            ) : null}
            {seller && state === 'locked' ? (
              <Button tone="quiet" disabled={busy} onClick={() => void onDeal('release', t('releaseStep', { dealId: dealId! }))}>
                {t('releaseEarly')}
              </Button>
            ) : null}
            {seller && state === 'locked' && windowPassed ? (
              <Button tone="secondary" disabled={busy} onClick={() => void onDeal('refund', t('refundStep', { dealId: dealId! }))}>
                {t('refund')}
              </Button>
            ) : null}
            {(seller || buyer) && state === 'paid' ? (
              <Button tone="secondary" disabled={busy} onClick={() => void onDeal('dispute', t('disputeStep', { dealId: dealId! }))}>
                {t('dispute')}
              </Button>
            ) : null}
            {buyer && held ? (
              <Button tone="quiet" disabled={busy} onClick={() => void onDeal('returnToSeller', t('giveBackStep', { dealId: dealId! }))}>
                {t('giveBack')}
              </Button>
            ) : null}
            {dealId ? (
              <Button tone="quiet" disabled={busy} onClick={() => void act(sync)}>
                {t('sync')}
              </Button>
            ) : null}
          </div>
        )
      ) : null}
      {problem ? <p role="alert">{problem}</p> : null}
      {trade.escrowedAt ? (
        <p className="lt-hint">
          <PayTime value={trade.escrowedAt} />
        </p>
      ) : null}
    </section>
  );
}

function MarkPaidOnContract({
  title,
  description,
  review,
  ready,
  notReadyReason,
  onOpen,
  busy,
  onConfirm,
}: MarkPaidReview & { busy: boolean; onConfirm: () => void }) {
  const { t } = contractEscrowCopy.useCopy();
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Button
        tone="primary"
        disabled={busy}
        onClick={() => {
          onOpen();
          setOpened(true);
        }}
      >
        {busy ? t('busy') : title}
      </Button>
      {opened ? (
        <Dialog closeLabel={uiCopy.t('closeDialog')} title={payCopy.t('review', { title })} onClose={() => setOpened(false)}>
          <div className="lt-stack">
            <p className="lt-hint">{description}</p>
            {review}
            {ready ? null : <p className="lt-hint">{notReadyReason}</p>}
            <Button
              tone="primary"
              disabled={!ready}
              onClick={() => {
                setOpened(false);
                onConfirm();
              }}
            >
              {title}
            </Button>
          </div>
        </Dialog>
      ) : null}
    </>
  );
}
