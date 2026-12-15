import { useMemo, useState } from 'react';
import { decodeEventLog, parseAbi } from 'viem';
import { Button, Radio } from '@intafaced/ui/lit';
import type { ProtocolEscrowBuildInput, ProtocolEscrowDeal } from '@intafaced/contracts/protocol-escrow';
import { useResource } from '../../../shared/resource';
import { useApi } from '../../session';
import { createProtocolApi, shortAddress, useWallet, waitMined, WalletProvider, type SequenceResult } from '../../protocol';
import { PayDetails, PayTime } from '../volt/parts';
import type { PersonalPayApi } from '../pay-api';
import type { ContractEscrowOffer, Offer, Trade } from '../schemas';
import { contractEscrowCopy } from './contract-escrow-copy';
import { contractFigure } from './contract-escrow-units';
import { attachWhenLocked, DEAL_MINED_TIMEOUT_MS, pendingLocks, type PendingLock } from './contract-escrow-lock';

export type EscrowChoice = { kind: 'ledger' } | { kind: 'contract'; buyerWallet: string };

const DEAL_OPENED = parseAbi([
  'event DealOpened(uint256 indexed dealId, address indexed seller, address indexed buyer, address token, uint128 amount, address arbiter, uint8 timeoutDisposition, uint32 disputeWindow)',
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

export function ContractEscrowPanel(props: { pay: PersonalPayApi; trade: Trade; userId: string | null; reload: () => void }) {
  return (
    <WalletProvider>
      <ContractEscrowInner {...props} />
    </WalletProvider>
  );
}

const STATE_KEY = {
  open: 'stateOpen',
  locked: 'stateLocked',
  released: 'stateReleased',
  refunded: 'stateRefunded',
} as const;

function ContractEscrowInner({
  pay,
  trade,
  userId,
  reload,
}: {
  pay: PersonalPayApi;
  trade: Trade;
  userId: string | null;
  reload: () => void;
}) {
  const { t } = contractEscrowCopy.useCopy();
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
  const chainDeal: ProtocolEscrowDeal | null = deal.resource.status === 'ready' ? deal.resource.data : null;
  const connected = wallet.status === 'connected' && wallet.guard?.ok ? wallet.address : null;
  const figure = (units: string) => contractFigure(units, trade);
  const heldText = (units: string) => {
    const amount = figure(units);
    return amount === null ? t('dealHeldUnits', { units }) : t('dealHeldValue', { amount, asset: trade.asset });
  };
  const lockAfterVoid = seller && trade.status === 'cancelled' && trade.resolution === 'voided' && !dealId && pendingLock !== null;
  const lockedAfterCancel = trade.status === 'cancelled' && chainDeal?.state === 'locked';
  const approveAmount = figure(terms.units);

  const failed = (result: SequenceResult): string | null =>
    result.status === 'sent' ? null : result.status === 'rejected' ? 'rejected in the wallet' : result.message;

  const send = async (
    title: string,
    steps: Array<{ label: string; input: ProtocolEscrowBuildInput }>,
  ): Promise<SequenceResult | string> => {
    const built = [];
    for (const step of steps) {
      const call = await protocol.escrowBuild(step.input);
      if (!call.ok) return call.message || call.code || 'the call could not be built';
      built.push({ label: step.label, request: { kind: 'transaction' as const, to: call.data.to, data: call.data.data } });
    }
    return wallet.sendSequence({ title, steps: built, ...(escrowAddress ? { facts: [{ label: t('fact'), value: escrowAddress }] } : {}) });
  };

  const act = async (work: () => Promise<string | { notice: string } | null>) => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const why = await work();
      if (typeof why === 'string') setProblem(t('failed', { reason: why }));
      else if (why) setProblem(why.notice);
    } finally {
      setBusy(false);
      deal.reload();
      reload();
    }
  };

  const attachLock = async (lock: PendingLock) => {
    const outcome = await attachWhenLocked({
      readReceipt: wallet.receipt,
      lockHash: lock.lockHash,
      attach: () => pay.attachContractDeal(trade.id, lock.dealId),
    });
    if (outcome.kind === 'pending') return { notice: t('lockPending', { dealId: lock.dealId }) };
    pendingLocks.clear(trade.id);
    setPendingLock(null);
    if (outcome.kind === 'reverted') return { notice: t('lockReverted', { dealId: lock.dealId }) };
    return outcome.kind === 'refused' ? outcome.message : null;
  };

  const sync = async () => {
    const synced = await pay.syncContractDeal(trade.id);
    return synced.ok ? null : synced.message || synced.code || 'the order could not read the deal';
  };

  const fund = () =>
    act(async () => {
      const opened = await send(t('fundSteps'), [
        {
          label: approveAmount === null ? t('fundApproveUnits', { units: terms.units }) : t('fundApprove', { amount: approveAmount }),
          input: { action: 'approve', token: terms.token, amount: terms.units },
        },
        {
          label: t('fundOpen'),
          input: {
            action: 'open',
            buyer: terms.buyerWallet,
            token: terms.token,
            amount: terms.units,
            disputeWindowSeconds: terms.disputeWindowSeconds,
            timeout: 'refund_seller',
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
        if (escrowAddress && log.address.toLowerCase() !== escrowAddress.toLowerCase()) continue;
        try {
          const decoded = decodeEventLog({ abi: DEAL_OPENED, topics: log.topics as [`0x${string}`], data: log.data as `0x${string}` });
          if (decoded.args) newDeal = decoded.args.dealId.toString();
        } catch {}
      }
      if (!newDeal) return t('noDealId');
      const locked = await send(t('fundLockSteps'), [
        { label: t('fundLock', { dealId: newDeal }), input: { action: 'lock', dealId: newDeal } },
      ]);
      if (typeof locked === 'string') return locked;
      const lockWhy = failed(locked);
      if (lockWhy || locked.status !== 'sent') return lockWhy;
      const lock = { dealId: newDeal, lockHash: locked.hashes[0]! };
      pendingLocks.write(trade.id, lock);
      setPendingLock(lock);
      return attachLock(lock);
    });

  const onDeal = (action: 'release' | 'refund' | 'dispute' | 'settleTimeout', label: string) =>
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

  const stateText = chainDeal
    ? chainDeal.state === 'disputed'
      ? t('stateDisputed', { time: chainDeal.disputeDeadline ? new Date(chainDeal.disputeDeadline * 1000).toISOString() : '' })
      : t(STATE_KEY[chainDeal.state])
    : null;
  const wrongWallet =
    seller && connected && terms.sellerWallet && connected.toLowerCase() !== terms.sellerWallet.toLowerCase() ? terms.sellerWallet : null;
  const settleable =
    chainDeal?.state === 'disputed' && chainDeal.disputeDeadline !== null && chainDeal.chainTime >= chainDeal.disputeDeadline;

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
          [t('dealId'), <span data-testid="order-deal-id">{dealId ? `#${dealId}` : t('dealWaiting')}</span>],
          ...(stateText
            ? ([[t('dealState'), <span data-testid="order-deal-state">{stateText}</span>]] as [string, React.ReactNode][])
            : []),
          ...(chainDeal
            ? ([[t('dealHeld'), <span data-testid="order-deal-held">{heldText(chainDeal.held)}</span>]] as [string, React.ReactNode][])
            : []),
          [t('ledgerHeld'), <span data-testid="order-ledger-held">{t('ledgerHeldNone')}</span>],
          [t('disputeWindow'), t('disputeWindowValue', { seconds: String(terms.disputeWindowSeconds) })],
        ]}
      />
      {deal.resource.status === 'failed' && dealId ? (
        <p role="alert">{t('dealUnread', { reason: deal.resource.failure.message || deal.resource.failure.code || '' })}</p>
      ) : null}
      {seller && trade.status === 'fiat_sent' ? (
        <p className="lt-hint" data-testid="order-contract-seller-paid">
          {t('sellerPaid')}
        </p>
      ) : null}
      {lockedAfterCancel ? (
        <p role="alert" data-testid="order-contract-stranded">
          {t(seller ? 'strandedSeller' : 'strandedBuyer', { dealId: dealId! })}
        </p>
      ) : null}
      {((seller || buyer) && !['released', 'cancelled'].includes(trade.status)) || (seller && lockedAfterCancel) || lockAfterVoid ? (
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
          <p role="alert">{t('wrongWallet', { address: shortAddress(wrongWallet) })}</p>
        ) : (
          <div className="lt-actions" data-testid="order-contract-actions">
            {seller && (trade.status === 'created' || lockAfterVoid) && !dealId && pendingLock ? (
              <Button tone="primary" disabled={busy} onClick={() => void act(() => attachLock(pendingLock))}>
                {busy ? t('busy') : t('attachLock', { dealId: pendingLock.dealId })}
              </Button>
            ) : seller && trade.status === 'created' ? (
              <Button tone="primary" disabled={busy} onClick={() => void fund()}>
                {busy ? t('busy') : t('fund')}
              </Button>
            ) : null}
            {seller && trade.status === 'fiat_sent' && chainDeal?.state === 'locked' ? (
              <Button tone="primary" disabled={busy} onClick={() => void onDeal('release', t('releaseStep', { dealId: dealId! }))}>
                {t('release')}
              </Button>
            ) : null}
            {seller && (trade.status === 'escrowed' || trade.status === 'cancelled') && chainDeal?.state === 'locked' ? (
              <Button tone="secondary" disabled={busy} onClick={() => void onDeal('refund', t('refundStep', { dealId: dealId! }))}>
                {t('refund')}
              </Button>
            ) : null}
            {(seller || buyer) && trade.status === 'fiat_sent' && chainDeal?.state === 'locked' ? (
              <Button tone="secondary" disabled={busy} onClick={() => void onDeal('dispute', t('disputeStep', { dealId: dealId! }))}>
                {t('dispute')}
              </Button>
            ) : null}
            {settleable ? (
              <Button tone="secondary" disabled={busy} onClick={() => void onDeal('settleTimeout', t('settleStep', { dealId: dealId! }))}>
                {t('settle')}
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
