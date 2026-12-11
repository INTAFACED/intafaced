import { Stamp } from '../../shared/Stamp';
import { createSubscriptionWithRecovery } from './portal/payments/subscription-recovery';
import { DEFAULT_ASSET } from './portal/payments/asset-choices';
import { payCopy, PayCopy } from './copy';
import { useState } from 'react';
import { z } from 'zod';
import { useResource } from '../../shared/resource';
import { displayAmount } from '../../shared/money';
import { Button } from '@intafaced/ui/lit';
import { Grid } from './portal/volt/parts';
import type { BusinessPayApi } from './pay-api';
import { PayDetails, PayNotice, PayPagination, PaySection, PayState, ReviewedAction, Status } from './components';
import { validatedRecordMutation } from './BusinessPay';
import { CreateMandate } from './volt/CreateMandate';
import * as s from './schemas';
import {
  PAY_SUBSCRIPTION_LIST,
  PAY_SUBSCRIPTION_PRODUCT_READY,
  PAY_SUBSCRIPTION_GET,
  PAY_SUBSCRIPTION_LIST_EXECUTIONS,
  PAY_SUBSCRIPTION_PAUSE,
  PAY_SUBSCRIPTION_RESUME,
  PAY_SUBSCRIPTION_CANCEL,
} from '@intafaced/contracts/pay-subscription-procedures';
import { PAY_MANDATE_LIST, PAY_MANDATE_CANCEL, PAY_MANDATE_CREATE } from '@intafaced/contracts/pay-mandate-procedures';

export function MerchantBilling({ pay, invoices }: { pay: BusinessPayApi; invoices: boolean }) {
  const merchantId = pay.authority!.merchantId;
  const [limit, setLimit] = useState(50);
  const [selected, setSelected] = useState('');
  const [mandateId, setMandateId] = useState('');
  const [path, setPath] = useState('');
  const [projectedEnd, setProjectedEnd] = useState<string | null | undefined>();
  const mandates = useResource(
    (signal) => pay.queryRecord(PAY_MANDATE_LIST, { merchantId, limit }, signal).then((result) => s.listed(result)),
    `pay:mandates:${merchantId}:${limit}`,
  );
  const subscriptions = useResource(
    (signal) => pay.queryRecord(PAY_SUBSCRIPTION_LIST, { merchantId, limit }, signal).then((result) => s.listed(result)),
    `pay:subscriptions:${merchantId}:${limit}`,
  );
  const posture = useResource(
    (signal) => pay.queryRecord(PAY_SUBSCRIPTION_PRODUCT_READY, undefined, signal),
    `pay:subscription-posture:${merchantId}`,
  );
  function refresh() {
    mandates.reload();
    subscriptions.reload();
  }
  return (
    <div className="lt-stack">
      <PaySection title={payCopy.t('billingAvailability')}>
        <PayState resource={posture.resource} retry={posture.reload}>
          {(data) => (
            <>
              <PayNotice title={payCopy.t('recurringChargePosture')}>
                {data.paths.map((item) => `${item.path}: ${item.posture}`).join(' · ')}
                <PayCopy k="cardMandateChargingIsRefusedWith" /> {data.card.code}.
              </PayNotice>
              <PayNotice title={payCopy.t('preChargeNoticeIsNotConnected')}>
                {data.preChargeNotify.merchantReadable} <PayCopy k="customersHaveNotBeenNotifiedByThis" />
              </PayNotice>
            </>
          )}
        </PayState>
      </PaySection>
      {invoices ? (
        <PayNotice title={payCopy.t('standaloneInvoicingIsUnavailable')}>
          <PayCopy k="thereIsNoIndependentInvoiceCreateList" />
        </PayNotice>
      ) : (
        <>
          <CreateMandate pay={pay} refresh={refresh} />
          <PaySection title={payCopy.t('startASubscription')} description={payCopy.t('useAnExistingMandateAndAPath')}>
            <div className="form-stack pay-form">
              <label className="lt-field">
                <PayCopy k="activeMandate" />
                <select value={mandateId} onChange={(event) => setMandateId(event.target.value)}>
                  <option value="">{payCopy.t('chooseAMandate')}</option>
                  {mandates.resource.status === 'ready' &&
                    mandates.resource.data
                      .filter((mandate) => mandate.status === 'active')
                      .map((mandate) => (
                        <option key={mandate.id} value={mandate.id}>
                          {mandate.customerId} · {mandate.amount} {mandate.assetId} · {cadenceWord(mandate.cadence)}
                        </option>
                      ))}
                </select>
              </label>
              <label className="lt-field">
                <PayCopy k="subscriptionChargePath" />
                <select value={path} onChange={(event) => setPath(event.target.value)}>
                  <option value="">{payCopy.t('chooseASupportedPath')}</option>
                  {posture.resource.status === 'ready' &&
                    posture.resource.data.paths
                      .filter((row) => row.charge !== 'refuse')
                      .map((row) => (
                        <option value={row.path} key={row.path}>
                          {row.path} · {row.posture}
                        </option>
                      ))}
                </select>
              </label>
              <ReviewedAction
                title={payCopy.t('createSubscription')}
                description={payCopy.t('createTheScheduleUnderTheExistingCustomer')}
                review={
                  <PayDetails
                    values={[
                      [payCopy.t('mandate'), mandateId],
                      [payCopy.t('path'), path],
                    ]}
                  />
                }
                perform={() => createSubscriptionWithRecovery(pay, mandateId, path)}
                disabled={!mandateId || !path || Boolean(pay.access('pay:write'))}
                onConfirmed={(data) => {
                  setSelected(data.id);
                  refresh();
                }}
              />
            </div>
          </PaySection>
        </>
      )}
      <PaySection
        title={invoices ? payCopy.t('subscriptionInvoiceSources') : payCopy.t('subscriptions')}
        action={
          <Button tone="secondary" onClick={refresh}>
            <PayCopy k="refreshBilling" />
          </Button>
        }
      >
        <PayState resource={subscriptions.resource} retry={subscriptions.reload} empty={payCopy.t('noSubscriptionsReturned')}>
          {(rows) => (
            <>
              <Grid
                label={payCopy.t('subscriptions')}
                headers={[payCopy.t('customerSubscription'), payCopy.t('chargePath'), payCopy.t('nextRun'), payCopy.t('stateReason'), '']}
              >
                {rows.map((subscription) => (
                  <tr key={subscription.id}>
                    <td>
                      {subscription.customerId}
                      <small className="lt-hint">{subscription.id}</small>
                    </td>
                    <td>{subscription.path}</td>
                    <td>
                      <Stamp at={subscription.nextRunAt} />
                    </td>
                    <td>
                      <Status value={subscription.status} />
                      <small className="lt-hint">{subscription.stallReason ?? payCopy.t('noStallReasonReturned')}</small>
                    </td>
                    <td>
                      <Button
                        tone="quiet"
                        onClick={() => {
                          setSelected(subscription.id);
                          setProjectedEnd(undefined);
                        }}
                      >
                        <PayCopy k="open" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </Grid>
              <PayPagination count={rows.length} limit={limit} setLimit={setLimit} />
            </>
          )}
        </PayState>
      </PaySection>
      {selected && (
        <SubscriptionDetail
          key={selected}
          pay={pay}
          subscriptionId={selected}
          refresh={refresh}
          projectedEnd={projectedEnd}
          setProjectedEnd={setProjectedEnd}
        />
      )}
      {!invoices && (
        <PaySection title={payCopy.t('customerMandates')}>
          <PayState resource={mandates.resource} retry={mandates.reload} empty={payCopy.t('noMandatesReturned')}>
            {(rows) => (
              <>
                <Grid
                  label={payCopy.t('mandates')}
                  headers={[
                    payCopy.t('customer'),
                    payCopy.t('authorizedAmount'),
                    payCopy.t('ceiling'),
                    payCopy.t('cadenceWindow'),
                    payCopy.t('status'),
                    '',
                  ]}
                >
                  {rows.map((mandate) => (
                    <tr key={mandate.id}>
                      <td>{mandate.customerId}</td>
                      <td className="lt-num">
                        {displayAmount(mandate.amount)} {mandate.assetId}
                      </td>
                      <td className="lt-num">
                        {mandate.ceiling === null ? payCopy.t('noCeilingSupplied') : `${displayAmount(mandate.ceiling)} ${mandate.assetId}`}
                      </td>
                      <td>
                        {cadenceWord(mandate.cadence)}
                        <small className="pay-cell-note">
                          <Stamp at={mandate.startsAt} /> → {mandate.endsAt ? <Stamp at={mandate.endsAt} /> : payCopy.t('openEnded')}
                        </small>
                      </td>
                      <td>
                        <Status value={mandate.status} />
                      </td>
                      <td>
                        {mandate.status === 'active' && (
                          <ReviewedAction
                            title={payCopy.t('cancelMandate')}
                            description={payCopy.t('cancelThisMandateImmediatelyAndCascadeCancellation')}
                            review={
                              <PayDetails
                                values={[
                                  [payCopy.t('customer'), mandate.customerId],
                                  [payCopy.t('mandate'), mandate.id],
                                ]}
                              />
                            }
                            perform={() =>
                              pay.mutateRecord(PAY_MANDATE_CANCEL, { mandateId: mandate.id }, 'pay:write', `mandate:${mandate.id}`)
                            }
                            onConfirmed={refresh}
                            disabled={Boolean(pay.access('pay:write'))}
                          />
                        )}
                      </td>
                    </tr>
                  ))}
                </Grid>
                <PayPagination count={rows.length} limit={limit} setLimit={setLimit} />
              </>
            )}
          </PayState>
        </PaySection>
      )}
    </div>
  );
}
/** A billing cadence in words, never the service's raw value. An unknown one is shown as it came rather than guessed. */
export function cadenceWord(cadence: string): string {
  return cadence === 'daily'
    ? payCopy.t('daily')
    : cadence === 'weekly'
      ? payCopy.t('weekly')
      : cadence === 'monthly'
        ? payCopy.t('monthly')
        : cadence;
}
/** Has the person typed anything? The asset starts on the default, so only a different asset counts: an untouched form never warns. */
export function mandateFormDirty(form: {
  customer: string;
  asset: string;
  amount: string;
  ceiling: string;
  starts: string;
  ends: string;
  rail: string;
  reference: string;
}): boolean {
  const { asset, ...typed } = form;
  return asset !== DEFAULT_ASSET || Object.values(typed).some(Boolean);
}
/** Sends the validated `mandate.create` mutation for `CreateMandate`, keeping the call site in this file. */
export function submitCreateMandate(
  pay: BusinessPayApi,
  form: {
    customer: string;
    asset: string;
    amount: string;
    ceiling: string;
    cadence: string;
    starts: string;
    ends: string;
    rail: string;
    reference: string;
  },
) {
  return validatedRecordMutation(
    pay,
    PAY_MANDATE_CREATE,
    {
      merchantId: pay.authority!.merchantId,
      customerId: form.customer,
      assetId: form.asset,
      amount: form.amount,
      cadence: form.cadence,
      startsAt: form.starts ? new Date(form.starts).toISOString() : '',
      ...(form.ends ? { endsAt: new Date(form.ends).toISOString() } : {}),
      ...(form.ceiling ? { ceiling: form.ceiling } : {}),
      ...(form.rail ? { railAdapter: form.rail } : {}),
      ...(form.reference ? { railMandateRef: form.reference } : {}),
    },
    z.object({
      merchantId: s.id,
      customerId: z.string().min(1).max(128),
      assetId: s.asset,
      amount: s.positiveAmount,
      ceiling: s.amount.optional(),
      cadence: z.enum(['daily', 'weekly', 'monthly']),
      startsAt: z.string().datetime({ offset: true }),
      endsAt: z.string().datetime({ offset: true }).optional(),
      railAdapter: z.string().max(64).optional(),
      railMandateRef: z.string().max(256).optional(),
    }),
    'pay:write',
    'mandate-create',
  );
}
function SubscriptionDetail({
  pay,
  subscriptionId,
  refresh,
  projectedEnd,
  setProjectedEnd,
}: {
  pay: BusinessPayApi;
  subscriptionId: string;
  refresh: () => void;
  projectedEnd: string | null | undefined;
  setProjectedEnd: (value: string | null) => void;
}) {
  const [limit, setLimit] = useState(50);
  const record = useResource(
    (signal) => pay.queryRecord(PAY_SUBSCRIPTION_GET, { subscriptionId }, signal),
    `pay:subscription:${pay.authority!.merchantId}:${subscriptionId}`,
  );
  const executions = useResource(
    (signal) => pay.queryRecord(PAY_SUBSCRIPTION_LIST_EXECUTIONS, { subscriptionId, limit }, signal),
    `pay:subscription-executions:${pay.authority!.merchantId}:${subscriptionId}:${limit}`,
  );
  function reload() {
    record.reload();
    executions.reload();
    refresh();
  }
  const locked = Boolean(pay.guard.status(`${pay.authority!.userId}:subscription:${subscriptionId}`));
  return (
    <PaySection
      title={payCopy.t('subscriptionAndInvoiceHistory')}
      action={
        <Button tone="secondary" onClick={reload}>
          <PayCopy k="refreshSubscription" />
        </Button>
      }
    >
      <PayState resource={record.resource} retry={record.reload}>
        {(subscription) => (
          <div className="lt-stack">
            <PayDetails
              values={[
                [payCopy.t('subscription'), subscription.id],
                [payCopy.t('mandate'), subscription.mandateId],
                [payCopy.t('state'), subscription.status],
                [payCopy.t('nextRun'), subscription.nextRunAt],
                [payCopy.t('paused'), subscription.pausedAt ?? payCopy.t('noRecordedPause')],
                [payCopy.t('resumed'), subscription.resumedAt ?? payCopy.t('noRecordedResume')],
                [payCopy.t('stallReason'), subscription.stallReason ?? payCopy.t('noneReturned')],
              ]}
            />
            {projectedEnd !== undefined && (
              <p role="status">
                <PayCopy k="theServiceProjectedTheResumedEndAs" /> {projectedEnd ?? payCopy.t('openEnded2')}.
              </p>
            )}
            {locked && (
              <PayNotice title={payCopy.t('originalSubscriptionActionIsUnresolved')}>
                <PayCopy k="refreshTheScheduleAndStatusNoNew" />
              </PayNotice>
            )}
            <div className="lt-actions">
              {subscription.status === 'active' && (
                <ReviewedAction
                  title={payCopy.t('pauseSubscription')}
                  description={payCopy.t('pauseTheSubscriptionWithoutReversingSettledInvoices')}
                  perform={() =>
                    pay.mutateRecord(PAY_SUBSCRIPTION_PAUSE, { subscriptionId }, 'pay:write', `subscription:${subscriptionId}`)
                  }
                  disabled={locked || Boolean(pay.access('pay:write'))}
                  onConfirmed={reload}
                />
              )}
              {subscription.status === 'paused' && (
                <ReviewedAction
                  title={payCopy.t('resumeSubscription')}
                  description={payCopy.t('theServiceReSpacesTheScheduleAnd')}
                  perform={() =>
                    pay.mutateRecord(PAY_SUBSCRIPTION_RESUME, { subscriptionId }, 'pay:write', `subscription:${subscriptionId}`)
                  }
                  disabled={locked || Boolean(pay.access('pay:write'))}
                  onConfirmed={(data) => {
                    setProjectedEnd(data.projectedEnd);
                    reload();
                  }}
                />
              )}
              {['active', 'paused'].includes(subscription.status) && (
                <ReviewedAction
                  title={payCopy.t('cancelSubscription')}
                  description={payCopy.t('cancelThisSubscriptionImmediatelySettledInvoiceExecutions')}
                  perform={() =>
                    pay.mutateRecord(PAY_SUBSCRIPTION_CANCEL, { subscriptionId }, 'pay:write', `subscription:${subscriptionId}`)
                  }
                  disabled={locked || Boolean(pay.access('pay:write'))}
                  onConfirmed={reload}
                />
              )}
            </div>
            <PayState resource={executions.resource} retry={executions.reload} empty={payCopy.t('noExecutionsRecordedForThisSubscription')}>
              {(rows) => (
                <>
                  <Grid
                    label={payCopy.t('subscriptionInvoiceExecutions')}
                    headers={[
                      payCopy.t('periodAttempted'),
                      payCopy.t('exactAmount'),
                      payCopy.t('outcome'),
                      payCopy.t('paymentReference'),
                      payCopy.t('notice'),
                    ]}
                  >
                    {rows.map((execution) => (
                      <tr key={execution.id}>
                        <td>
                          {execution.occurrence}
                          <small className="lt-hint">
                            <Stamp at={execution.attemptedAt} />
                          </small>
                        </td>
                        <td className="lt-num">
                          {displayAmount(execution.amount)}
                          <small className="lt-hint">
                            <PayCopy k="assetDefinedByTheMandate" />
                          </small>
                        </td>
                        <td>
                          <Status value={execution.status} />
                          <small className="lt-hint">{execution.rejectionCode ?? ''}</small>
                        </td>
                        <td>{execution.paymentId ?? payCopy.t('noPaymentCreated')}</td>
                        <td>
                          {execution.notifyStatus ?? payCopy.t('notSupplied')}
                          <small className="lt-hint">{execution.notifyCode ?? ''}</small>
                        </td>
                      </tr>
                    ))}
                  </Grid>
                  <PayPagination count={rows.length} limit={limit} setLimit={setLimit} />
                </>
              )}
            </PayState>
          </div>
        )}
      </PayState>
    </PaySection>
  );
}
