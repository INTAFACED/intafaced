import { useState, type ReactNode } from 'react';
import { Button, Select } from '@intafaced/ui/lit';
import type { ApiResult } from '../../shared/api';
import { PayAmount, PayDetails, PayTime, ReviewedAction } from './volt/parts';
import { payCopy } from './copy';
import { cancelCopy } from './p2p-cancel-copy';
import { orderCopy } from './p2p-order-copy';
import { P2P_BUYER_CANCEL_REASONS, P2P_SELLER_CANCEL_REASONS, type P2pCancelReason } from '@intafaced/contracts/p2p-cancel';
import type { Trade } from './schemas';

export function CancelOrder({
  trade,
  seller,
  reviewValues,
  perform,
  onConfirmed,
  disabled,
}: {
  trade: Trade;
  seller: boolean;
  reviewValues: [string, ReactNode][];
  perform: (code: P2pCancelReason, current: () => boolean) => Promise<ApiResult<Trade>>;
  onConfirmed: () => void;
  disabled: boolean;
}) {
  const { Copy, t } = cancelCopy.useCopy();
  const order = orderCopy.useCopy();
  const [code, setCode] = useState<P2pCancelReason | ''>('');
  const reasons: readonly P2pCancelReason[] = seller ? P2P_SELLER_CANCEL_REASONS : P2P_BUYER_CANCEL_REASONS;
  return (
    <div className="lt-stack" data-testid="order-cancel">
      {seller ? null : (
        <p className="lt-muted" role="note">
          <Copy k="paidWarning" />
        </p>
      )}
      <Select
        label={<Copy k="reasonLabel" />}
        value={code}
        onChange={(value) => setCode(value as P2pCancelReason | '')}
        options={[{ value: '', label: t('reasonPick') }, ...reasons.map((reason) => ({ value: reason, label: t(`reason_${reason}`) }))]}
      />
      <ReviewedAction
        title={payCopy.t('cancelOrder')}
        description={order.t('cancelBody')}
        review={
          <div className="lt-stack">
            <PayDetails
              values={[
                ...reviewValues,
                [order.t('refundTo'), <span lang="zxx">{trade.sellerId}</span>],
                [payCopy.t('assetQuantity'), <PayAmount value={trade.amount} unit={trade.asset} label={payCopy.t('assetQuantity')} />],
                [
                  payCopy.t('externalPayment'),
                  <PayAmount value={trade.fiatAmount} unit={trade.fiatCurrency} label={payCopy.t('externalPayment')} />,
                ],
                [t('reasonGiven'), code ? t(`reason_${code}`) : t('noReasonCode')],
              ]}
            />
          </div>
        }
        ready={code !== ''}
        notReadyReason={t('reasonRequired')}
        perform={(current) => perform(code as P2pCancelReason, current)}
        onConfirmed={onConfirmed}
        disabled={disabled || code === ''}
        disabledReason={t('reasonRequired')}
      />
    </div>
  );
}

export function RequestCancel() {
  const { Copy } = cancelCopy.useCopy();
  return (
    <div className="lt-stack" data-testid="order-request-cancel">
      <Button tone="secondary" disabled aria-describedby="order-request-cancel-why">
        <Copy k="requestTitle" />
      </Button>
      <p className="lt-muted" id="order-request-cancel-why">
        <Copy k="requestParked" />
      </p>
    </div>
  );
}

export function OrderRefund({ trade }: { trade: Trade }) {
  const { Copy, t } = cancelCopy.useCopy();
  const cancel = trade.cancelReason ?? null;
  const who: [string, ReactNode][] = cancel
    ? [
        [t('cancelledBy'), t(`by_${cancel.by}`)],
        ...(cancel.by === 'buyer' || cancel.by === 'seller'
          ? ([[t('reasonGiven'), cancel.code ? t(`reason_${cancel.code}`) : t('noReasonCode')]] satisfies [string, ReactNode][])
          : []),
      ]
    : [];
  if (trade.resolution === 'voided') {
    return (
      <section aria-label={t('refundTitle')} data-testid="order-refund">
        <PayDetails values={who} />
        <p className="lt-muted">{trade.contract?.dealId ? t('voidedContract', { dealId: trade.contract.dealId }) : <Copy k="voided" />}</p>
      </section>
    );
  }
  return (
    <section aria-label={t('refundTitle')} data-testid="order-refund">
      <h3>{t('refundTitle')}</h3>
      <PayDetails
        values={[
          ...who,
          [t('refundAmount'), <PayAmount value={trade.amount} unit={trade.asset} label={t('refundAmount')} />],
          [t('refundPosted'), trade.settledAt ? <PayTime value={trade.settledAt} /> : t('refundPending')],
        ]}
      />
    </section>
  );
}
