import { accountStatusSchema, type AccountRestriction } from '@intafaced/contracts/identity-account-status';
import { IDENTITY_ACCOUNT_STATUS_MINE } from '@intafaced/contracts/identity-account-status-procedures';
import { IDENTITY_KYC_LEVELS_DESCRIBE } from '@intafaced/contracts/identity-kyc-procedures';
import { Panel, PLine, Row, StatusWord } from '@intafaced/ui/app';
import { dates } from '../../data';
import { callAs } from '../../shared/api';
import { usePreferences } from '../../shared/preferences';
import { useResource } from '../../shared/resource';
import { heldLevelWords, uiCopy } from '../../shared/ui-copy';
import { useSession } from '../session';
import { AccountAppeals } from './AccountAppeals';
import { accountStatusCopy as copy } from './account-status-copy';
import { Failure, Loading } from '../../shared/app-feedback';
import { verificationCapabilitiesCopy } from './verification-capabilities-copy';
import { verificationLadderCopy } from './verification-ladder-copy';
import { asCleared, levelGates, type Ladder, type LevelGate } from './desk/ladder';
import type { useVerificationLevel } from './screen/hub';

type LevelRead = ReturnType<typeof useVerificationLevel>['resource'];

export function useAccountStatus() {
  const { api, userId } = useSession();
  return useResource(
    (signal) =>
      userId
        ? callAs(api, IDENTITY_ACCOUNT_STATUS_MINE, undefined, accountStatusSchema, { signal })
        : Promise.resolve({ ok: true as const, data: null }),
    `account-status:${userId}`,
  );
}

/** What the held level opens and what waits for a higher one; `held` says it in a sentence. */
export function useLevelGates(level: LevelRead): { ladder: Ladder | null; gates: LevelGate[]; held: string | null } {
  const { api, userId } = useSession();
  const words = verificationLadderCopy.useCopy().t;
  const ui = uiCopy.useCopy().t;
  const { resource } = useResource((signal) => api.call(IDENTITY_KYC_LEVELS_DESCRIBE, {}, { signal }), `account-desk-ladder:${userId}`);
  const mine = level.status === 'ready' ? level.data : null;
  const ladder = resource.status === 'ready' ? asCleared(resource.data, mine?.tradingOnly) : null;
  return {
    ladder,
    gates: levelGates(ladder, words),
    held: mine && heldLevelWords(ui, mine.tradingOnly ? 'trading' : mine.tier),
  };
}

export function AccountStatus({ level }: { level: LevelRead }) {
  const { resource, reload } = useAccountStatus();
  const { gates, held } = useLevelGates(level);
  return <AccountStatusPanel resource={resource} reload={reload} gates={gates} held={held} />;
}

export function AccountStatusPanel({
  resource,
  reload,
  gates = [],
  held = null,
}: ReturnType<typeof useAccountStatus> & { gates?: readonly LevelGate[]; held?: string | null }) {
  const { t, Copy } = copy.useCopy();
  const { timeZone } = usePreferences();

  const body = () => {
    if (resource.status === 'loading') return <Loading />;
    if (resource.status === 'failed')
      return (
        <>
          <PLine>
            <strong className="app-t1">
              <Copy k="failedTitle" />
            </strong>
          </PLine>
          <Failure result={resource.failure} retry={reload} />
        </>
      );
    const status = resource.data;
    if (!status) return null;
    const gated = gates.filter((gate) => !('action' in gate && status.cannot.some((c) => c.action === gate.action)));
    const canStill = status.canStill.filter((action) => !gated.some((gate) => 'action' in gate && gate.action === action));
    const graceUntil = status.state === 'closed' ? (status.restrictions.find((r) => r.kind === 'closed')?.graceUntil ?? null) : null;
    const stateTone = status.state === 'active' ? 'done' : status.state === 'restricted' ? 'waiting' : 'plain';
    return (
      <div>
        <PLine>
          <StatusWord tone={stateTone}>
            <span data-testid="account-status__state" data-state={status.state} data-grace-until={graceUntil ?? undefined}>
              {graceUntil ? (
                <Copy k="closing" params={{ time: dates.stamp(graceUntil, timeZone) }} />
              ) : (
                <Copy
                  k={
                    status.state === 'active' && status.restrictions.length > 0
                      ? 'activeWithRecords'
                      : status.state === 'active' && gated.length > 0
                        ? 'activeGated'
                        : status.state
                  }
                />
              )}
            </span>
          </StatusWord>
        </PLine>
        <h3 className="app-subhead">
          <Copy k="canStill" />
        </h3>
        <ul className="app-rows" data-testid="account-status__can">
          {canStill.length === 0 ? (
            <li>
              <Row size="one" name={<Copy k="nothing" />} />
            </li>
          ) : (
            canStill.map((action) => (
              <li key={action}>
                <Row size="one" name={t(`action_${action}`)} />
              </li>
            ))
          )}
        </ul>
        {status.cannot.length > 0 || gated.length === 0 ? (
          <>
            <h3 className="app-subhead">
              <Copy k="cannot" />
            </h3>
            <ul className="app-rows" data-testid="account-status__cannot">
              {status.cannot.length === 0 ? (
                <li>
                  <Row size="one" name={<Copy k="nothing" />} />
                </li>
              ) : (
                status.cannot.map((c) => (
                  <li key={c.action} data-kind={c.kind}>
                    <Row size="one" name={t(`action_${c.action}`)} />
                  </li>
                ))
              )}
            </ul>
          </>
        ) : null}
        {gated.length > 0 && (
          <>
            <h3 className="app-subhead">
              <Copy k="waits" />
            </h3>
            {held ? <PLine>{held}</PLine> : null}
            <ul className="app-rows" data-testid="account-status__waits">
              {gated.map((gate) => (
                <li key={'action' in gate ? gate.action : gate.screen}>
                  <Row
                    name={'action' in gate ? t(`action_${gate.action}`) : t(`screen_${gate.screen}`)}
                    sub={t('needsLevel', { level: gate.needs })}
                  />
                </li>
              ))}
            </ul>
          </>
        )}
        {status.restrictions.length > 0 && (
          <>
            <h3 className="app-subhead">
              <Copy k="restrictionsTitle" />
            </h3>
            <RestrictionList restrictions={status.restrictions} />
          </>
        )}
        <AccountAppeals restrictions={status.restrictions} />
      </div>
    );
  };

  return (
    <Panel title={<Copy k="title" />} headingId="account-status-title" id="account-status" testId="account-status">
      {body()}
    </Panel>
  );
}

export function RestrictionList({ restrictions, labelledBy }: { restrictions: readonly AccountRestriction[]; labelledBy?: string }) {
  const { t, Copy } = copy.useCopy();
  const capabilities = verificationCapabilitiesCopy.useCopy();
  const { timeZone } = usePreferences();
  const lift = (r: AccountRestriction) => {
    switch (r.lift.by) {
      case 'staff':
        return (
          <>
            <Copy k="liftStaff" />{' '}
            <a className="app-link" href="/help">
              {t('contactSupport')}
            </a>
          </>
        );
      case 'owner_after_wait':
        return (
          <>
            {r.lift.availableAt ? (
              <Copy k="liftWait" params={{ time: dates.stamp(r.lift.availableAt, timeZone) }} />
            ) : (
              <Copy k="liftWaitUnset" />
            )}{' '}
            <a className="app-link" href="/uc/safe">
              {t('manageFreeze')}
            </a>
          </>
        );
      case 'owner_after_ask':
        return (
          <>
            {!r.lift.askedAt ? (
              <Copy k="liftAsk" />
            ) : r.lift.availableAt ? (
              <Copy k="liftAsked" params={{ time: dates.stamp(r.lift.availableAt, timeZone) }} />
            ) : (
              <Copy k="liftWaitUnset" />
            )}{' '}
            <a className="app-link" href="/uc/safe">
              {t('manageFreeze')}
            </a>
          </>
        );
      case 'none':
        return <Copy k="liftNone" />;
      case 'owner_unlock':
        return (
          <>
            {r.lift.endsAt ? (
              <Copy k="liftUnlockAsked" params={{ time: dates.stamp(r.lift.endsAt, timeZone) }} />
            ) : (
              <Copy k="liftUnlockNotAsked" />
            )}{' '}
            <a className="app-link" href="/uc/safe">
              {t('manageLock')}
            </a>
          </>
        );
    }
  };

  const reason = (r: AccountRestriction) => {
    if (r.owner)
      return (
        <>
          {r.owner.text ?? t('ownerUnlisted')} {r.owner.guidance && <Copy k="ownerNext" params={{ guidance: r.owner.guidance }} />}
        </>
      );
    return r.reasonCode ? <Copy k="reason" params={{ reason: t(`reason_${r.reasonCode}`) }} /> : <Copy k="noReason" />;
  };
  return (
    <ul className="app-rows" data-testid="account-status__restrictions" aria-labelledby={labelledBy}>
      {restrictions.map((r) => (
        <li
          key={`${r.kind}:${r.capability ?? ''}`}
          data-kind={r.kind}
          data-capability={r.capability ?? ''}
          data-reason={r.reasonCode ?? r.owner?.code ?? ''}
        >
          <Row
            name={
              <strong>
                {r.capability ? (
                  <>
                    <capabilities.Copy k={r.capability} /> <Copy k="switchedOff" />
                  </>
                ) : (
                  t(`kind_${r.kind as Exclude<AccountRestriction['kind'], 'capability_off'>}`)
                )}
              </strong>
            }
            sub={
              <>
                {reason(r)} {r.since && <Copy k="since" params={{ time: dates.stamp(r.since, timeZone) }} />}{' '}
                {r.kind === 'trading_restricted' && <Copy k="stops_trading_restricted" />}
                {r.kind === 'capability_off' && (
                  <Copy
                    k={
                      r.blocks.includes('trade')
                        ? 'capabilityStopsTrade'
                        : r.blocks.includes('withdraw_to_address')
                          ? 'capabilityStopsTransfer'
                          : r.blocks.length > 0
                            ? 'capabilityStops'
                            : 'capabilityStopsNothing'
                    }
                  />
                )}{' '}
                {lift(r)}
              </>
            }
          />
        </li>
      ))}
    </ul>
  );
}
