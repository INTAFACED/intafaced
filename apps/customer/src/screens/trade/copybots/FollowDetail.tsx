import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  Input,
  KeyValue,
  Table,
  Tabs,
  TabsList,
  TabsPanel,
  TabsTab,
  type BadgeTone,
  type TableColumn,
} from '@intafaced/ui';
import { StepUpConfirm } from '../../../features/money/StepUpConfirm';
import { CopiedPositions, SkippedCopies } from './FollowCopies';
import { VenueCopiedFills, VenueCopiedOrders } from './VenueCopies';
import { displayAmount } from '../../../shared/money';
import type { z } from 'zod';
import type { copyFollowSchema } from '../../../features/trade/tool-api';
import { useResource } from '../../../shared/resource';
import type { CopyDesk, CopyPosition, RoomApi } from './api';
import { SizingChoices, sizingWord, type SizingChoice } from './FollowWizard';
import { roomCopy } from './copy';
import type { WriteGuard } from './guard';
import { InfoNote, RefusalNote } from './parts';
import { localeDateTime } from '@intafaced/i18n/display';

export type Follow = z.infer<typeof copyFollowSchema>;
export type FollowAction = 'pause' | 'resume' | 'stop' | 'detach' | 'flatten';
type CopiesTab = 'orders' | 'positions' | 'skipped';

/** The asset the follow's limits are counted in: the shared quote asset of its markets, or '' when they differ. */
export function quoteAsset(follow: Follow): string {
  const quotes = new Set(follow.permittedMarkets.map((m) => m.split(/[/-]/)[1] ?? ''));
  return quotes.size === 1 ? [...quotes][0]! : '';
}
const withAsset = (amount: string, asset: string) => (asset ? `${displayAmount(amount)} ${asset}` : displayAmount(amount));

export const STATE_TONE: Record<string, BadgeTone> = {
  ACTIVE: 'lime',
  PAUSED: 'warn',
  STOPPING: 'warn',
  CLOSE_ONLY: 'warn',
  STOPPED: 'neutral',
  DETACHED: 'neutral',
};
export function stateWord(state: string): string {
  const word: Record<string, string> = {
    ACTIVE: 'Active',
    PAUSED: 'Paused',
    STOPPING: 'Stopping',
    // Stopped with close-only: no new trades, the leader's closes still close what was copied (CB-copy-09).
    CLOSE_ONLY: 'Stopping',
    STOPPED: 'Stopped',
    DETACHED: 'Left',
  };
  return word[state.toUpperCase()] ?? 'Unknown state';
}
export const isCloseOnly = (follow: Follow) => follow.relationshipState.toUpperCase() === 'CLOSE_ONLY';

/** Which actions the follow's state allows, and the reason for the ones it does not (kept on screen, never hidden). */
export function allowedActions(follow: Follow): Record<FollowAction, string | null> {
  const state = follow.relationshipState.toUpperCase();
  const live = state === 'ACTIVE';
  const paused = state === 'PAUSED';
  const done = state === 'DETACHED';
  return {
    pause: live ? null : 'Only an active follow can be paused',
    resume: paused ? null : 'Only a paused follow can be resumed',
    stop: live || paused ? null : 'This follow has already stopped',
    detach: done ? 'You have already left this leader' : null,
    flatten: done ? 'You have already left this leader' : null,
  };
}

const ACTION_COPY: Record<FollowAction, { button: string; title: string; effect: string }> = {
  pause: {
    button: 'Pause',
    title: 'Pause this follow?',
    effect: 'New trades stop being copied right away. Positions already open stay as they are. You can resume any time.',
  },
  resume: { button: 'Resume', title: 'Resume this follow?', effect: 'New trades will be copied again, within the limits you set.' },
  stop: {
    button: 'Stop',
    title: 'Stop this follow?',
    effect:
      'New trades stop being copied. While automatic copying is on, when the leader closes a trade you copied, your copy is closed too. Nothing else is sold for you, and you can leave the leader at any time.',
  },
  detach: {
    button: 'Leave leader',
    title: 'Leave this leader?',
    effect: 'The follow ends. Positions already open become yours to manage. Nothing is sold for you.',
  },
  flatten: {
    button: 'Close copied positions',
    title: 'Close copied positions and leave?',
    effect: 'Your copied positions are closed at the market price, then the follow ends. Prices can move and fees apply.',
  },
};

// One key per close-all: the step-up confirms exactly this follow and this key, so each new close-all gets a new one.
const newFlattenKey = () => `flatten-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** `showFailure` is off while Edit limits is open: that form shows the shared guard's refusal itself, once. */
export function FollowActions({
  follow,
  api,
  guard,
  onDone,
  showFailure = true,
}: {
  follow: Follow;
  api: RoomApi;
  guard: WriteGuard;
  onDone: () => void;
  showFailure?: boolean;
}) {
  const { t } = roomCopy.useCopy();
  const [asking, setAsking] = useState<FollowAction | null>(null);
  // A close-all sells at market, so it is confirmed with a passkey or authenticator code first (J-copy-bots-otc-03 #4).
  const [confirmingFlatten, setConfirmingFlatten] = useState<string | null>(null);
  const allowed = allowedActions(follow);
  const order: FollowAction[] = ['pause', 'resume', 'stop', 'detach', 'flatten'];
  const run = (action: FollowAction, call: () => ReturnType<RoomApi['stop']>) =>
    void guard.run({ kind: 'copy', id: follow.followId, symbol: follow.permittedMarkets.join(','), operation: action }, call, onDone);
  const send = (action: FollowAction) => {
    setAsking(null);
    if (action === 'flatten') return setConfirmingFlatten(newFlattenKey());
    run(action, () => (action === 'stop' ? api.stop(follow.followId) : api.followAction(action, follow.followId)));
  };
  const flatten = (requestId: string, stepUpApprovalId: string | null) => {
    setConfirmingFlatten(null);
    run('flatten', () => api.flatten({ followId: follow.followId, requestId, stepUpApprovalId }));
  };
  return (
    <div className="cb-actions">
      <div className="lt-actions">
        {order.map((action) => (
          <Button
            key={action}
            variant={action === 'flatten' ? 'secondary' : 'secondary'}
            size={32}
            disabled={allowed[action] !== null || guard.busy || guard.locked}
            onClick={() => setAsking(action)}
          >
            {t(ACTION_COPY[action].button as 'Pause')}
          </Button>
        ))}
      </div>
      <ul className="cb-why">
        {order
          .filter((action) => allowed[action] !== null)
          .map((action) => (
            <li key={action}>
              {t(ACTION_COPY[action].button as 'Pause')}: {t(allowed[action]! as 'Only an active follow can be paused')}
            </li>
          ))}
      </ul>
      {showFailure && guard.failure ? <RefusalNote failure={guard.failure} /> : null}
      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && setAsking(null)}>
        <AlertDialogContent>
          {asking ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>{t(ACTION_COPY[asking].title as 'Pause this follow?')}</AlertDialogTitle>
                <AlertDialogDescription>{t(ACTION_COPY[asking].effect as 'Pause')}</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogClose render={<Button variant="secondary" />}>{t('Not now')}</AlertDialogClose>
                <Button onClick={() => send(asking)}>{t(ACTION_COPY[asking].button as 'Pause')}</Button>
              </AlertDialogFooter>
            </>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
      <Dialog open={confirmingFlatten !== null} onOpenChange={(open) => !open && setConfirmingFlatten(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('Confirm it’s you')}</DialogTitle>
            <DialogDescription>{t('Your copied positions are closed at the market price, then the follow ends.')}</DialogDescription>
          </DialogHeader>
          {confirmingFlatten !== null ? (
            <StepUpConfirm
              request={() => ({
                scope: 'trade.step_up.copy.flatten',
                purpose: 'copy.flatten',
                target: follow.followId,
                fields: { followId: follow.followId, requestId: confirmingFlatten },
              })}
              words={{
                why: t('Confirm it’s you to close your copied positions and leave this leader.'),
                code: t('Authenticator code'),
                codeHint: t('The 6-digit code from your authenticator app'),
                codeShort: t('Enter all 6 digits'),
                noFactor: t('You have no passkey or authenticator app, so closing everything cannot be confirmed.'),
                sendWithout: t('Send without confirming'),
              }}
              disabled={guard.busy}
              onApproved={(id) => flatten(confirmingFlatten, id)}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Whether this follow can have automatic copying turned on or off, and the reason when it cannot. */
export function copyingSwitch(follow: Follow): { on: boolean; blocked: string | null } {
  const on = follow.sessionKeyGranted && !follow.sessionKeyRevoked;
  const state = follow.relationshipState.toUpperCase();
  if (on) return { on, blocked: null };
  return { on, blocked: state === 'ACTIVE' || state === 'PAUSED' ? null : 'This follow has already stopped' };
}

function CopyingSwitch({ follow, api, guard, onDone }: { follow: Follow; api: RoomApi; guard: WriteGuard; onDone: () => void }) {
  const { t } = roomCopy.useCopy();
  const { on, blocked } = copyingSwitch(follow);
  const send = () =>
    void guard.run(
      { kind: 'copy', id: follow.followId, symbol: follow.permittedMarkets.join(','), operation: on ? 'copying-off' : 'copying-on' },
      () => (on ? api.stopCopying(follow.followId) : api.grantCopying(follow.followId)),
      onDone,
    );
  return (
    <div className="cb-actions">
      <p>
        {on && isCloseOnly(follow)
          ? t('Only the leader’s closes are copied for you. Turning automatic copying off stops those too.')
          : on
            ? t('Each new trade the leader makes is copied for you, within your limits.')
            : t('Trades are not copied for you until you turn on automatic copying.')}
      </p>
      <div className="lt-actions">
        <Button variant="secondary" size={32} disabled={blocked !== null || guard.busy || guard.locked} onClick={send}>
          {on ? t('Turn off automatic copying') : t('Turn on automatic copying')}
        </Button>
      </div>
      {blocked ? <p className="cb-why">{t(blocked as 'This follow has already stopped')}</p> : null}
    </div>
  );
}

const sideWord = (side: CopyPosition['side']) => (side === 'buy' ? 'Buy' : 'Sell');
const ORDER_STATE: Record<string, string> = {
  pending: 'Sending',
  open: 'Open',
  filled: 'Filled',
  cancelled: 'Cancelled',
  rejected: 'Refused',
  expired: 'Expired',
  recovery_required: 'Being checked',
  hold_unknown: 'Being checked',
};

function CopiedOrders({ follow, api }: { follow: Follow; api: RoomApi }) {
  const { t } = roomCopy.useCopy();
  const { resource, reload } = useResource((signal) => api.followPositions(follow.followId, signal), `positions:${follow.followId}`);
  const columns: TableColumn<CopyPosition>[] = [
    { id: 'market', header: t('Market'), value: (r) => r.market, pin: 'start' },
    { id: 'side', header: t('Side'), value: (r) => t(sideWord(r.side) as 'Buy') },
    { id: 'qty', header: t('Amount'), value: (r) => r.qty, numeric: true, cell: (r) => displayAmount(r.qty) },
    { id: 'filled', header: t('Filled'), value: (r) => r.filledQty, numeric: true, cell: (r) => displayAmount(r.filledQty) },
    { id: 'price', header: t('Price'), value: (r) => r.price, numeric: true, cell: (r) => displayAmount(r.price) },
    { id: 'status', header: t('State'), value: (r) => t((ORDER_STATE[r.status] ?? 'Unknown state') as 'Open') },
    { id: 'placed', header: t('Placed'), value: (r) => localeDateTime(new Date(r.placedAt)), width: 200 },
  ];
  if (resource.status === 'failed') return <RefusalNote failure={resource.failure} retry={reload} />;
  return (
    <Table
      label={t('Copied orders')}
      columns={columns}
      rows={resource.status === 'ready' ? resource.data.positions : []}
      getRowId={(r) => r.orderId}
      status={resource.status === 'loading' ? 'loading' : 'ready'}
      minWidth={760}
      emptyState={
        <EmptyState
          size="inline"
          title={t('No copied orders')}
          reason={t('A copy appears here when the leader trades and automatic copying is on.')}
        />
      }
    />
  );
}

/**
 * Opening Edit limits takes the Edit limits button away while it holds focus. Left alone, focus falls to the page and
 * the dialog pulls it back to itself a frame later, out of any field the person has already reached (issue 8684). So
 * the form takes focus itself, in the same commit that shows it: a keyboard user starts here, and nothing moves later.
 * Stable, so React calls it once, when the form appears.
 */
const takeFocus = (form: HTMLElement | null) => form?.focus({ preventScroll: true });

/**
 * Edit limits on a follow (J-copy-bots-otc-02). The sizing mode is shown as chosen and stays locked: a change is sent and
 * the service refuses it by name, so the screen never claims a lock it doesn't hold. A cap left blank clears it.
 */
export function EditLimits({
  follow,
  api,
  guard,
  desk,
  onDone,
  onCancel,
}: {
  follow: Follow;
  api: RoomApi;
  guard: WriteGuard;
  desk: CopyDesk | null;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { t } = roomCopy.useCopy();
  const asset = quoteAsset(follow);
  const [sizing, setSizing] = useState<SizingChoice>(follow.sizingMode ?? 'fixed_amount');
  const [perMarket, setPerMarket] = useState(follow.maxPerMarket ?? '');
  const [perDay, setPerDay] = useState(follow.maxPerDay ?? '');
  const save = () =>
    void guard.run(
      { kind: 'copy', id: follow.followId, symbol: follow.permittedMarkets.join(','), operation: 'amend' },
      () => api.amendFollow({ followId: follow.followId, sizingMode: sizing, maxPerMarket: perMarket, maxPerDay: perDay }),
      onDone,
    );
  return (
    <section ref={takeFocus} tabIndex={-1} aria-label={t('Edit limits')} className="lt-stack">
      {guard.failure ? <RefusalNote failure={guard.failure} /> : null}
      <SizingChoices value={sizing} onChange={setSizing} name={`sizing-${follow.followId}`} />
      <Field label={t('Most per contract ({asset})', { asset })} hint={t('Optional. The most copied into one market.')}>
        <Input kind="decimal" value={perMarket} onValueChange={setPerMarket} precision={8} trailing={asset} />
      </Field>
      <Field label={t('Most per day ({asset})', { asset })} hint={t('Optional. Copying resumes the next day once reached.')}>
        <Input kind="decimal" value={perDay} onValueChange={setPerDay} precision={8} trailing={asset} />
      </Field>
      <InfoNote>
        {desk?.minInvestment
          ? t('Minimum investment: {min} {asset}', { min: displayAmount(desk.minInvestment), asset })
          : t('The platform hasn’t set a minimum investment, so no copy can start.')}
      </InfoNote>
      <InfoNote>{t('Spot copying uses no leverage, so there is no leverage limit to set.')}</InfoNote>
      <div className="lt-actions">
        <Button size={32} onClick={save} loading={guard.busy} disabled={guard.locked}>
          {t('Save changes')}
        </Button>
        <Button variant="secondary" size={32} onClick={onCancel} disabled={guard.busy}>
          {t('Cancel')}
        </Button>
      </div>
    </section>
  );
}

export function FollowDetail({
  follow,
  onClose,
  api,
  guard,
  desk = null,
  onChanged,
  venue = false,
}: {
  follow: Follow | null;
  onClose: () => void;
  api: RoomApi;
  guard: WriteGuard;
  desk?: CopyDesk | null;
  onChanged: () => void;
  /** Venue mode: the copies are the person's own venue orders, read from the venue (J-copy-bots-otc-01 #8). */
  venue?: boolean;
}) {
  const { t } = roomCopy.useCopy();
  const [tab, setTab] = useState<CopiesTab>('orders');
  const [editing, setEditing] = useState(false);
  return (
    <Dialog open={follow !== null} onOpenChange={(open) => !open && onClose()}>
      {/* Wide enough for the Positions tab's tables to show every cell whole: at 5xl their profit share and fee cells were cut short. */}
      <DialogContent className="cb-dialog max-w-7xl">
        {follow ? (
          <>
            <DialogHeader>
              <DialogTitle>{t('Follow of {leader}', { leader: follow.leaderRef ?? follow.leaderId ?? '' })}</DialogTitle>
              <DialogDescription>
                <Badge tone={STATE_TONE[follow.relationshipState.toUpperCase()] ?? 'neutral'}>
                  {t(stateWord(follow.relationshipState) as 'Active')}
                </Badge>{' '}
                {follow.newIntentFenced ? t('New trades are not being copied') : t('New trades are being copied')}
              </DialogDescription>
            </DialogHeader>
            {isCloseOnly(follow) ? (
              <InfoNote tone="warn">
                {copyingSwitch(follow).on
                  ? t('Close-only: the leader’s closes still close your copied positions.')
                  : t('Close-only: turn on automatic copying for the leader’s closes to close your copied positions.')}
              </InfoNote>
            ) : null}
            <h3 className="cb-h3">{t('Your limits')}</h3>
            <KeyValue
              items={[
                { label: t('Markets'), value: follow.permittedMarkets.join(', ') },
                { label: t('How each copy is sized'), value: sizingWord(follow.sizingMode ?? 'fixed_amount', t) },
                {
                  label: t('Most per contract'),
                  value: follow.maxPerMarket ? withAsset(follow.maxPerMarket, quoteAsset(follow)) : t('Not set'),
                },
                {
                  label: t('Most per day'),
                  value: follow.maxPerDay ? withAsset(follow.maxPerDay, quoteAsset(follow)) : t('Not set'),
                },
                { label: t('Most per order'), value: withAsset(follow.maxNotionalPerOrder, quoteAsset(follow)) },
                { label: t('Most in total'), value: withAsset(follow.maxAggregateExposure, quoteAsset(follow)) },
                {
                  label: t('Fixed amount per copied order'),
                  value: follow.fixedOrderSize ? withAsset(follow.fixedOrderSize, quoteAsset(follow)) : t('Not set'),
                },
                {
                  label: t('Reserved for this copy'),
                  value: !follow.reserve
                    ? t('Not set')
                    : follow.reserve.released
                      ? t('Released')
                      : withAsset(follow.reserve.amount, follow.reserve.asset),
                },
                {
                  label: t('Stop at a loss of'),
                  value: follow.maxLoss === null ? t('Not set') : withAsset(follow.maxLoss, quoteAsset(follow)),
                },
                { label: t('Used now'), value: withAsset(follow.currentExposure, quoteAsset(follow)) },
                { label: t('Left to use'), value: withAsset(follow.remainingExposure, quoteAsset(follow)) },
                { label: t('Permission ends'), value: localeDateTime(new Date(follow.expiresAt)) },
                { label: t('Country'), value: follow.region },
                {
                  label: t('Copy permission'),
                  value: follow.sessionKeyRevoked ? t('Withdrawn') : follow.sessionKeyGranted ? t('Granted') : t('Not granted'),
                },
              ]}
            />
            {editing ? (
              <EditLimits
                follow={follow}
                api={api}
                guard={guard}
                desk={desk}
                onDone={() => {
                  setEditing(false);
                  onChanged();
                }}
                onCancel={() => setEditing(false)}
              />
            ) : (
              <Button
                variant="secondary"
                size={32}
                disabled={follow.relationshipState.toUpperCase() === 'DETACHED' || guard.busy || guard.locked}
                onClick={() => {
                  guard.setFailure(null);
                  setEditing(true);
                }}
              >
                {t('Edit limits')}
              </Button>
            )}
            <h3 className="cb-h3">{t('Result so far')}</h3>
            <KeyValue
              items={[
                { label: t('Profit or loss'), value: null, hint: t('The service does not report it') },
                { label: t('Fees paid'), value: null, hint: t('The service does not report it') },
                { label: t('Leader profit share'), value: null, hint: t('Not set by the platform') },
              ]}
            />
            <Tabs value={tab} onValueChange={(next) => setTab(next as CopiesTab)}>
              <TabsList divider aria-label={t('What was copied')}>
                <TabsTab value="orders">{t('Copied orders')}</TabsTab>
                <TabsTab value="positions">{t('Positions')}</TabsTab>
                <TabsTab value="skipped">{t('Skipped')}</TabsTab>
              </TabsList>
              <TabsPanel value="orders">
                {tab === 'orders' ? (
                  venue ? (
                    <VenueCopiedOrders follow={follow} api={api} />
                  ) : (
                    <CopiedOrders follow={follow} api={api} />
                  )
                ) : null}
              </TabsPanel>
              <TabsPanel value="positions">
                {tab === 'positions' ? (
                  <>
                    <CopiedPositions follow={follow} api={api} guard={guard} />
                    {venue ? <VenueCopiedFills follow={follow} api={api} /> : null}
                  </>
                ) : null}
              </TabsPanel>
              <TabsPanel value="skipped">{tab === 'skipped' ? <SkippedCopies follow={follow} api={api} /> : null}</TabsPanel>
            </Tabs>
            <h3 className="cb-h3">{t('Automatic copying')}</h3>
            <CopyingSwitch follow={follow} api={api} guard={guard} onDone={onChanged} />
            <h3 className="cb-h3">{t('Change this follow')}</h3>
            <FollowActions follow={follow} api={api} guard={guard} onDone={onChanged} showFailure={!editing} />
            <InfoNote>
              {t(
                'A position you copied is sold only when you close it, when you choose Close copied positions, or after a stop when the leader closes that trade.',
              )}
            </InfoNote>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
