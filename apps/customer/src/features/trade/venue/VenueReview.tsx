import { useState, type ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { Sheet } from '@intafaced/ui/lit/templates';
import { useMounted } from '../../../shared/outside';
import { uiCopy } from '../../../shared/ui-copy';
import { displayAmount, parseAmount } from '../../../shared/money';
import { draftId, keys, type AsOf, type OrderIntent, type VenuePreview, type VenueUp } from '../venue-api';
import {
  AsOfLine,
  Known,
  KnownAmount,
  OutcomeLine,
  UnsentNote,
  word,
  type ActionResult,
  type RunAction,
  type VenueAccount,
} from './VenueKit';
import { venueCopy } from './venue-copy';
import { PracticeMark } from '../../../shared/PracticeMark';
import { useKeyboardStart, useStood, type Unsent } from './keyboard-start';
import { PricesAway } from './PricesAway';
import { usePricesAway } from './prices-away';
import { moneyUnit } from './own-step';

export const bpsPercent = (bps: number): string => String(bps / 100);

export function requiredBuilderFeeBps(
  status: Pick<VenueUp, 'builder'>,
  preview?: Pick<VenuePreview, 'builderFeeBps'> | null,
): string | null {
  if (preview && preview.builderFeeBps !== undefined) return preview.builderFeeBps;
  return status.builder?.feeBps ?? null;
}

export function builderApproved(
  account: VenueAccount,
  status: VenueUp,
  requiredBps: string | null = status.builder?.feeBps ?? null,
): boolean | null {
  if (!status.builder || requiredBps === null) return null;
  const approved = account.approval.data?.value;
  if (approved === undefined) return null;
  return parseAmount(approved) >= parseAmount(requiredBps);
}

export function builderApprovalLine(
  published: boolean,
  approved: boolean | null,
  carriesBuilderFee = true,
): 'Builder approval not needed' | 'Builder fee owner blank' | 'Not known' | 'Builder approved' | 'Builder not approved' {
  if (!carriesBuilderFee) return 'Builder approval not needed';
  if (!published) return 'Builder fee owner blank';
  if (approved === null) return 'Not known';
  return approved ? 'Builder approved' : 'Builder not approved';
}

type BuilderFeePreview = Pick<VenuePreview, 'kind' | 'builderFee' | 'builderFeeBps' | 'feeDiscount'>;

const zeroFee = (fee: VenuePreview['builderFee']): boolean => fee.known && /^0(\.0+)?$/.test(fee.value.amount);

export function carriesBuilderFee(p: Pick<VenuePreview, 'builderFee' | 'builderFeeBps'>): boolean {
  return p.builderFeeBps === undefined ? !zeroFee(p.builderFee) : p.builderFeeBps !== null;
}

export function fillsNothing(p: BuilderFeePreview): boolean {
  const free = /^0(\.0+)?$/.test(p.builderFeeBps ?? '') || (p.feeDiscount?.bps ?? 0) >= 10_000;
  return zeroFee(p.builderFee) && !free && (p.kind === 'perpetual' || carriesBuilderFee(p));
}

function ExactAmount({ value }: { value: VenuePreview['venueFee'] }) {
  return (
    <>
      <Known value={value.known ? { known: true, value: value.value.amount } : { known: false }} />{' '}
      {value.known ? moneyUnit(value.value.asset) : ''}
    </>
  );
}

export function BuilderFeeAmount({ preview: p, exact = false }: { preview: BuilderFeePreview; exact?: boolean }) {
  const { t } = venueCopy.useCopy();
  if (fillsNothing(p)) return t('Builder none no fill');
  if (!carriesBuilderFee(p)) return t('Builder none spot buy');
  return exact ? <ExactAmount value={p.builderFee} /> : <KnownAmount value={p.builderFee} />;
}

export function ReviewDialog({
  orderFirst = false,
  title,
  preview,
  intent,
  status,
  account,
  owner,
  run,
  confirmLabel,
  confirmDisabled = false,
  unsent = 'read first',
  beforeConfirm,
  figures,
  extra,
  after,
  result,
  ring = null,
  onRingEnd,
  priceExpired,
  byKey = false,
  warned = false,
  onFeeApproved,
  onConfirm,
  onClose,
}: {
  orderFirst?: boolean;
  title: string;
  preview: AsOf<VenuePreview>;
  intent: OrderIntent;
  status: VenueUp;
  account: VenueAccount;
  owner: string;
  run: RunAction;
  confirmLabel: string;
  confirmDisabled?: boolean;
  /** What it says to an Enter that is not on the send button: why nothing was sent, or null once something was. */
  unsent?: Unsent | null;
  beforeConfirm?: ReactNode;
  figures?: ReactNode;
  extra?: ReactNode;
  after?: ReactNode;
  result: ActionResult | null;
  ring?: 'buy' | 'sell' | null;
  onRingEnd?: () => void;
  priceExpired?: () => boolean;
  /** Enter on a typed line opened it, so the next Enter sends, as soon as nothing in it has to be read or ticked first (`warned`). */
  byKey?: boolean;
  warned?: boolean;
  onFeeApproved?: () => void;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = venueCopy.useCopy();
  const { t: ui, languageFor: uiLanguage } = uiCopy.useCopy();
  const p = preview.value;
  const away = usePricesAway(intent.symbol);
  const carries = carriesBuilderFee(p);
  const requiredBps = requiredBuilderFeeBps(status, p);
  const approved = carries ? builderApproved(account, status, requiredBps) : true;
  const [approving, setApproving] = useState<ActionResult | null>(null);
  const [approvalDraft] = useState(() => draftId());
  const [busy, setBusy] = useState(false);
  const open = useMounted();
  const feeBps = requiredBps ?? '';

  async function approve(): Promise<boolean> {
    if (!status.builder || !requiredBps || busy) return false;
    setBusy(true);
    const answer = await run(
      { kind: 'approve_builder_fee', builder: status.builder.address, maxFeeBps: requiredBps },
      {
        actionKey: keys.builderApproval(owner, status.builder.address, requiredBps, undefined, approvalDraft),
        resendLostWithSameSignature: true,
      },
    );
    setBusy(false);
    setApproving(answer);
    account.reload();
    return answer.kind === 'outcome' && answer.outcome.accepted;
  }

  async function confirm() {
    if (approved !== true) {
      if (approved !== false || !(await approve()) || !open.current) return;
      if (priceExpired?.()) return onFeeApproved?.();
    }
    setApproving(null);
    onConfirm();
  }

  async function approveFirst() {
    if ((await approve()) && open.current) onFeeApproved?.();
  }

  const blocked =
    approved === null ||
    busy ||
    confirmDisabled ||
    away !== null ||
    (result !== null && result.kind !== 'rejected' && result.kind !== 'wallet_failed');
  const stood = useStood(byKey);
  // Once it was answered, another Enter must neither send again nor close it before the answer is read.
  const start = useKeyboardStart(byKey, stood && !blocked && !warned && approved === true && result === null, () =>
    busy || result !== null ? null : stood ? unsent : 'too early',
  );

  const actions = (
    <>
      {approved === false ? (
        <Button tone="primary" disabled={busy} onClick={() => void approveFirst()}>
          {t('Approve in wallet')}
        </Button>
      ) : null}
      <OutcomeLine result={approving} owner={owner} approval={{ confirm: confirmLabel }} />
      {beforeConfirm}
      <PricesAway away={away} />
      <UnsentNote why={result === null ? start.unsent : null} confirm={confirmLabel} />
      <div className="lt-row">
        <Button
          tone={approved === false ? 'secondary' : 'primary'}
          disabled={blocked}
          {...start.send}
          onClick={() => void confirm()}
          data-lit-ring={ring ?? undefined}
          onAnimationEnd={(e) => {
            if (e.animationName === 'lit-ring-clear') onRingEnd?.();
          }}
        >
          {confirmLabel}
        </Button>
        <Button tone="secondary" onClick={onClose}>
          {t('Close review')}
        </Button>
      </div>
      {result?.kind === 'outcome' && result.outcome.accepted && result.outcome.order?.status !== 'canceled' ? (
        <p role="status">{t('Order placed')}</p>
      ) : null}
      <OutcomeLine result={result} owner={owner} />
    </>
  );

  return (
    <Sheet
      open
      title={title}
      mark={<PracticeMark />}
      onClose={onClose}
      closeLabel={ui('closeDialog')}
      closeLang={uiLanguage('closeDialog')}
    >
      <section data-testid="venue-review" data-order-first={orderFirst || undefined} className="lt-stack" {...start.review}>
        {!orderFirst && beforeConfirm ? actions : null}
        <dl className="lt-kv">
          {orderFirst ? extra : null}
          <div>
            <dt>{t(p.atTrigger ? 'Venue locks then' : 'Venue locks')}</dt>
            <dd className="lt-num lt-end" data-line="lock">
              {displayAmount(p.lock.amount)} {moneyUnit(p.lock.asset)}
            </dd>
          </div>
          <div>
            <dt>{t('Venue fee')}</dt>
            <dd className="lt-num lt-end" data-line="venue-fee">
              <ExactAmount value={p.venueFee} />
            </dd>
          </div>
          <div>
            <dt>{t('Our builder fee')}</dt>
            <dd className="lt-num lt-end" data-line="builder-fee">
              {!carries || status.builder ? (
                <BuilderFeeAmount preview={p} exact />
              ) : (
                <span role="alert">{t('Builder fee owner blank')}</span>
              )}
            </dd>
          </div>
          {carries && p.feeDiscount ? (
            <div>
              <dt>{t('Builder fee discount')}</dt>
              <dd className="lt-num lt-end" data-line="builder-fee-discount" data-source={p.feeDiscount.source}>
                {p.feeDiscount.source === 'coupon'
                  ? t('Builder discount coupon', { code: p.feeDiscount.code, pct: bpsPercent(p.feeDiscount.bps) })
                  : t('Builder discount rank', { pct: bpsPercent(p.feeDiscount.bps) })}
              </dd>
            </div>
          ) : null}
          {figures}
          <div>
            <dt>{t('Fee role')}</dt>
            <dd data-line="role">{word(t, 'role', p.role)}</dd>
          </div>
          {p.atTrigger ? null : (
            <div>
              <dt>{t('Time in force')}</dt>
              <dd data-line="tif">{word(t, 'tif', intent.timeInForce)}</dd>
            </div>
          )}
          <div>
            <dt>{t('Sent once')}</dt>
            <dd className="lt-end" data-line="client-id" data-order-key={intent.clientOrderKey}>
              {t('Sent once line')}
            </dd>
          </div>
          {orderFirst ? null : extra}
          <div>
            <dt>{t('Builder approval')}</dt>
            <dd data-line="builder-approval">{t(builderApprovalLine(status.builder !== null, approved, carries), { bps: feeBps })}</dd>
          </div>
        </dl>
        <AsOfLine asOf={preview.asOf} />
        {!orderFirst && beforeConfirm ? null : actions}
        {after}
      </section>
    </Sheet>
  );
}
