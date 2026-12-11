// volt-room: /pay/payouts/new
// volt-room: portal:payout-new
import { useState } from 'react';
import { Select } from '@intafaced/ui/lit';
import { useResource } from '../../../../shared/resource';
import { useMerchantAccess } from '../access/MerchantAccess';
import { useUnsavedForm } from '../useUnsavedForm';
import type { PortalApi } from '../api';
import { useNow, useUrlParam } from '../hooks';
import { activeHalts } from '../model';
import { DateTime } from '../ui/DateTime';
import { formatMoney } from '../ui/format';
import { uiCopy } from '../ui/copy';
import { FlowRoom } from '../volt/FlowRoom';
import { Empty, Facts, Failure, Gate, HaltNotice, LinkButton, Loading, MoneyText, NotConfigured, Section } from '../volt/parts';
import { Review } from '../volt/Review';
import { TestBanner } from './kit-parts';
import { useTestMode } from './test-mode';
import { mc } from './copy';
import { useMoneyReason } from '../access/MoneyAction';
import { describeDestination, isDefaultDestination } from './destination';
import { PAYOUT_RETRY_ENABLED } from './payout-retry';
import {
  approvalsBySettlement,
  defaultDestination,
  destinationOfApproval,
  isApprovedToSend,
  payoutBlock,
  payoutHeadroom,
  splitPayable,
  type PayoutBlock,
} from './model';
import { settlementName } from './Settlements';
import { PartnerInstantPayoutLine } from './PartnerTerms';
import type { PayPayoutDestinationItem as DestinationItem } from '@intafaced/contracts/pay-portal-reads';
import type { Settlement } from '../schemas';
import type { ApiResult } from '../../../../shared/api';

export type PayoutOutcome =
  | { route: 'approval'; id: string }
  | { route: 'sent'; id: string; status: string }
  | { route: 'used'; id: string };

type T = ReturnType<typeof mc.useCopy>['t'];
type Refusal = { ok: false; reason: 'error'; code: string; message: string };
const localRefusal = (message: string): Refusal => ({ ok: false, reason: 'error', code: 'portal.local', message });

export function payoutProblem(
  t: T,
  input: {
    allowed: boolean;
    settlement: unknown;
    haltsRead: 'loading' | 'ready' | 'failed';
    block: PayoutBlock;
    dest: unknown;
    sending: boolean;
    maySend: boolean;
    stepReason?: string | null;
  },
): string | null {
  if (!input.allowed) return t('pnNotAllowed');
  if (input.stepReason) return input.stepReason;
  if (!input.settlement) return t('pnBlock_nothing');
  if (input.haltsRead === 'loading') return t('pnHaltsLoading');
  if (input.haltsRead === 'failed') return t('pnHaltsFailed');
  if (input.block) return t(`pnBlock_${input.block}` as 'pnBlock_paused');
  if (!input.dest) return t('pnPickDestination');
  if (input.sending && !input.maySend) return t('pnOwnerSends');
  return null;
}

export async function submitPayout(input: {
  portal: PortalApi;
  merchantId: string;
  t: T;
  settlement: { id: string } | null;
  dest: { railId: string } | null;
  sending: boolean;
  maySend: boolean;
  stepReason?: string | null;
}): Promise<ApiResult<PayoutOutcome>> {
  const { portal, merchantId, t, settlement, dest, sending, maySend, stepReason = null } = input;
  if (!settlement || !dest) return localRefusal(t('pnPickDestination'));
  if (stepReason) return localRefusal(stepReason);
  const send = async (): Promise<ApiResult<PayoutOutcome>> => {
    if (!maySend) return localRefusal(t('pnOwnerSends'));
    if (stepReason) return localRefusal(stepReason);
    const sent = await portal.sendPayout({ settlementId: settlement.id, railId: dest.railId });
    return sent.ok ? { ok: true, data: { route: 'sent', id: sent.data.id, status: sent.data.status } } : clearingWords(t, sent);
  };
  if (sending) return send();
  const asked = await portal.requestPayoutApproval({ merchantId, settlementId: settlement.id, railId: dest.railId });
  if (asked.ok) {
    const status = asked.data.status;
    if (status === 'approved') return send();
    if (status === 'pending') return { ok: true, data: { route: 'approval', id: asked.data.settlementId } };
    if (status === 'consumed') return { ok: true, data: { route: 'used', id: asked.data.settlementId } };
    return localRefusal(
      status === 'expired' ? t('pnAskExpired') : t('pnAskStatus', { status: t(`pnAskWord_${status}` as 'pnAskWord_voided') }),
    );
  }
  if (asked.code !== 'pay.approval_not_required' && !asked.message.startsWith('pay.approval_not_required')) return clearingWords(t, asked);
  return send();
}

function clearingWords<R>(t: T, result: Extract<ApiResult<R>, { ok: false }>): ApiResult<R> {
  return result.code === 'pay.payout_clearing_pending' ? { ...result, message: t('rClearingPending') } : result;
}

export function NoPayable({ waitingN }: { waitingN: number }) {
  const { t } = mc.useCopy();
  return waitingN > 0 ? (
    <Empty title={t('pnWaitingTitle')} action={<LinkButton href="/pay/approvals?status=pending">{t('pnWaitingAction')}</LinkButton>}>
      {t(waitingN === 1 ? 'pnWaitingBodyOne' : 'pnWaitingBodyMany', { n: waitingN })}
    </Empty>
  ) : (
    <Empty title={t('pnNoneTitle')} action={<LinkButton href="/pay/settlements">{t('pnNoneAction')}</LinkButton>}>
      {t('pnNoneBody')}
    </Empty>
  );
}

export function PayoutNewRoom({ portal }: { portal: PortalApi }) {
  return <FlowRoom need="payout.request">{({ merchantId }) => <PayoutNew portal={portal} merchantId={merchantId} />}</FlowRoom>;
}

function PayoutNew({ portal, merchantId }: { portal: PortalApi; merchantId: string }) {
  const { t } = mc.useCopy();
  const locale = uiCopy.useCopy().requestedLocale;
  const test = useTestMode();
  const now = useNow(30_000);
  const { access, can } = useMerchantAccess();
  const sendReason = useMoneyReason('payout', 'send');
  const requestReason = useMoneyReason('payout', 'request');
  const [picked, setPicked] = useUrlParam('settlement', '');
  const [destPicked, setDest] = useState('');
  const ready = useResource(async (s) => {
    const [posted, failed, pending, held] = await Promise.all([
      portal.settlementPage(merchantId, { status: 'posted' }, undefined, s),
      PAYOUT_RETRY_ENABLED ? portal.settlementPage(merchantId, { status: 'failed' }, undefined, s) : Promise.resolve(null),
      portal.settlementPage(merchantId, { status: 'pending' }, undefined, s),
      portal.clearing(merchantId, s),
    ]);
    if (!posted.ok) return posted;
    const retry = failed?.ok ? failed.data.items : [];
    const waitingOnRail = new Set(held.ok ? held.data.held.map((h) => h.settlementId).filter(Boolean) : []);
    const clearing = pending.ok ? pending.data.items.filter((p) => waitingOnRail.has(p.id)) : [];
    return { ok: true as const, data: { ...posted.data, items: [...posted.data.items, ...retry], clearing } };
  }, `money:payable:${merchantId}`);
  const destinations = useResource((s) => portal.destinationPage(merchantId, undefined, s), `money:destinations:${merchantId}`);
  const usage = useResource((s) => portal.usage(merchantId, s), `money:usage:${merchantId}`);
  const halts = useResource((s) => portal.haltStatus(merchantId, s), `money:halts:${merchantId}`);
  const partner = useResource((s) => portal.partnerTerms(merchantId, s), `money:partner-terms:${merchantId}`);
  const requests = useResource(async (s) => {
    const read = await portal.approvalPage(merchantId, {}, undefined, s);
    return read.ok ? { ok: true as const, data: 'items' in read.data ? read.data.items : read.data } : read;
  }, `money:approvals-all:${merchantId}`);
  const [done, setDone] = useState<PayoutOutcome | null>(null);
  useUnsavedForm(Boolean(destPicked) && !done, t('mnUnsaved'));
  const reload = () => {
    ready.reload();
    partner.reload();
    destinations.reload();
    usage.reload();
    halts.reload();
    requests.reload();
  };
  if (done)
    return (
      <div className="lt-stack">
        <p className="lt-callout" role="status">
          {done.route === 'approval'
            ? t('pnDoneApproval')
            : done.route === 'used'
              ? t('pnDoneUsed')
              : done.status === 'paid_out'
                ? t('pnDoneSent')
                : t('pnDoneCheck')}
        </p>
        <div className="lt-actions">
          <LinkButton tone="primary" href={`/pay/payouts/${encodeURIComponent(picked || done.id)}`}>
            {t('pnOpenPayout')}
          </LinkButton>
          <LinkButton href="/pay/payouts">{t('pnAllPayouts')}</LinkButton>
        </div>
      </div>
    );
  return (
    <div className="lt-stack">
      <HaltNotice resource={halts.resource} scopes={['payout']} />
      <TestBanner />
      <Section title={t('partnerInstantTitle')} description={t('partnerInstantBody')}>
        <PartnerInstantPayoutLine terms={partner.resource} test={test} />
      </Section>
      <Gate resource={ready.resource} retry={reload} rows={3}>
        {(page) => {
          const waiting = requests.resource.status === 'ready' ? approvalsBySettlement(requests.resource.data) : null;
          const { payable, waitingN } = splitPayable(page.items, waiting);
          const offered = [...payable, ...page.clearing];
          const settlement: Settlement | null = offered.find((s) => s.id === picked) ?? null;
          const dests: DestinationItem[] | null = destinations.resource.status === 'ready' ? destinations.resource.data.items : null;
          const approved = settlement && isApprovedToSend(waiting?.get(settlement.id)) ? waiting!.get(settlement.id)! : null;
          const approvedDest = destinationOfApproval(dests, approved);
          const dest =
            dests?.find((d) => d.id === destPicked) ??
            approvedDest ??
            defaultDestination(dests) ??
            (dests && dests.length === 1 ? dests[0]! : null);
          const sending = approved !== null && approvedDest !== null && dest?.id === approvedDest.id;
          const headroom = settlement && usage.resource.status === 'ready' ? payoutHeadroom(usage.resource.data, settlement.assetId) : null;
          const haltsRead = halts.resource.status;
          const paused =
            halts.resource.status === 'ready'
              ? (() => {
                  const h = activeHalts(halts.resource.data, ['payout']);
                  return h.unreadable || h.halts.length > 0;
                })()
              : false;
          const block: PayoutBlock = payoutBlock({
            settlement,
            paused,
            kybApproved: access.status === 'ready' && access.kybStatus !== null ? access.kybStatus === 'approved' : null,
            destinationCount: dests ? dests.length : null,
            remaining: headroom?.remaining ?? null,
          });
          const allowed = can('payout.request');
          const maySend = access.status !== 'ready' || access.role === 'owner';
          const stepReason = sending ? sendReason : requestReason;
          const problem = payoutProblem(t, { allowed, settlement, haltsRead, block, dest, sending, maySend, stepReason });
          return (
            <>
              {offered.length === 0 ? (
                <NoPayable waitingN={waitingN} />
              ) : (
                <form data-testid="form-stack" className="lt-stack" onSubmit={(e) => e.preventDefault()} noValidate>
                  <Section title={t('pnStep1')} description={t('pnStep1Body')}>
                    <Select
                      label={t('pnSettlement')}
                      value={settlement?.id ?? ''}
                      onChange={setPicked}
                      options={[
                        { value: '', label: t('pnChoose') },
                        ...offered.map((s) => ({
                          value: s.id,
                          label: `${settlementName(t, locale, s)} · ${formatMoney(s.net, s.assetId)} ${s.assetId}${s.status === 'failed' ? ` · ${t('pnRetryTag')}` : ''}${s.status === 'pending' ? ` · ${t('payoutStillClearing')}` : ''}`,
                        })),
                      ]}
                    />
                  </Section>
                  <Section title={t('pnStep2')} description={t('pnStep2Body')}>
                    {destinations.resource.status === 'loading' ? (
                      <Loading rows={1} />
                    ) : destinations.resource.status === 'failed' ? (
                      <Failure result={destinations.resource.failure} retry={destinations.reload} />
                    ) : dests && dests.length === 0 ? (
                      <Empty
                        title={t('pnNoDestTitle')}
                        action={<LinkButton href="/pay/payouts/destinations">{t('pnNoDestAction')}</LinkButton>}
                      >
                        {t('pnNoDestBody')}
                      </Empty>
                    ) : (
                      <Select
                        label={t('pnDestination')}
                        value={dest?.id ?? ''}
                        onChange={setDest}
                        options={[
                          { value: '', label: t('pnChoose') },
                          ...(dests ?? []).map((d) => ({
                            value: d.id,
                            label: `${describeDestination(t, d.kind, d.destinationMasked, d.railId)}${isDefaultDestination(d) ? ` · ${t('dstDefaultYes')}` : ''}${d.state === 'unverified' ? ` · ${t('pnDestUnverified')}` : d.state === 'held' ? ` · ${t('pnDestHeld')}` : ''}`,
                          })),
                        ]}
                      />
                    )}
                  </Section>
                  <Section title={t('pnStep3')} description={t('pnStep3Body')}>
                    {settlement ? (
                      <Facts
                        items={[
                          [t('colAmount'), <MoneyText value={settlement.net} asset={settlement.assetId} test={test} />],
                          [
                            t('pnLimit'),
                            headroom ? (
                              headroom.remaining !== null ? (
                                <>
                                  <MoneyText value={headroom.remaining} asset={settlement.assetId} test={test} /> {t('pnLimitLeft')}
                                </>
                              ) : (
                                <MoneyText value={headroom.limit} asset={settlement.assetId} test={test} />
                              )
                            ) : (
                              <NotConfigured>{t('pnLimitNone')}</NotConfigured>
                            ),
                          ],
                          [t('pnApproval'), sending ? t('pnApprovedFor') : t('pnApprovalBody')],
                        ]}
                      />
                    ) : (
                      <p className="lt-muted">{t('pnBlock_nothing')}</p>
                    )}
                    {approved && !sending && dest && (
                      <p className="lt-callout" role="note">
                        {t('pnApprovedOther')}
                      </p>
                    )}
                    {problem && (
                      <p className="lt-callout lt-callout-warn" role="note">
                        {problem}
                      </p>
                    )}
                    <Review<PayoutOutcome>
                      stepUp="payout"
                      title={sending ? t('pnSend') : t('pnSubmit')}
                      variant="primary"
                      description={sending ? t('pnSendReviewBody') : t('pnReviewBody')}
                      disabled={problem !== null}
                      disabledReason={problem ?? undefined}
                      review={
                        settlement && dest ? (
                          <Facts
                            items={[
                              [t('colAmount'), <MoneyText value={settlement.net} asset={settlement.assetId} test={test} />],
                              [t('apvTo'), describeDestination(t, dest.kind, dest.destinationMasked, dest.railId)],
                              [
                                t('pnLimit'),
                                headroom?.remaining != null ? (
                                  <>
                                    <MoneyText value={headroom.remaining} asset={settlement.assetId} test={test} /> {t('pnLimitLeft')}
                                  </>
                                ) : (
                                  t('pnLimitNone')
                                ),
                              ],
                              [t('pnApproval'), sending ? t('pnApprovedFor') : t('pnApprovalBody')],
                              [t('pnAsOf'), <DateTime value={new Date(now).toISOString()} />],
                            ]}
                          />
                        ) : undefined
                      }
                      perform={() => submitPayout({ portal, merchantId, t, settlement, dest, sending, maySend, stepReason })}
                      onConfirmed={setDone}
                    />
                  </Section>
                </form>
              )}
            </>
          );
        }}
      </Gate>
    </div>
  );
}
