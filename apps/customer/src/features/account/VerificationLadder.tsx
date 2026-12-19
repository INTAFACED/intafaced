import { useState } from 'react';
import { Figures, Key, Mark, Panel, PFoot, PLine, Row, Sheet, Skel } from '@intafaced/ui/app';
import {
  KYC_LADDER_LEVELS,
  type KycLadderFeatureState,
  type KycLadderLevel,
  type KycLadderRung,
} from '@intafaced/contracts/identity-kyc-levels';
import type { PayWithdrawalTierLimits } from '@intafaced/contracts/pay-withdrawal-tier-limits';
import { PAY_WITHDRAWAL_TIER_LIMITS } from '@intafaced/contracts/pay-withdrawal-procedures';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { Failure } from './kit-parts';
import { num } from '../../data/figures';
import { verificationPageCopy as pageCopy } from './verification-page-copy';
import { verificationLadderCopy as copy } from './verification-ladder-copy';
import { IDENTITY_KYC_LEVELS_DESCRIBE } from '@intafaced/contracts/identity-kyc-procedures';

const rank = (level: KycLadderLevel) => KYC_LADDER_LEVELS.indexOf(level);

function blockedKey(code: string): 'module_blocked' | 'region_blocked' | 'unavailable' {
  if (code === 'denied.module_blocked') return 'module_blocked';
  if (code === 'denied.region_blocked') return 'region_blocked';
  return 'unavailable';
}

export function VerificationLadder({
  onVerify,
  verifyDisabled,
  offered,
  statusTier,
}: {
  onVerify: (level: KycLadderLevel) => void;
  verifyDisabled: boolean;
  offered: readonly KycLadderLevel[];
  statusTier: KycLadderLevel | null;
}) {
  const { api, userId } = useSession();
  const { t, Copy } = copy.useCopy();
  const { resource, reload } = useResource(
    (signal) => api.call(IDENTITY_KYC_LEVELS_DESCRIBE, {}, { signal }),
    `verification-ladder:${userId}:${statusTier ?? 'reading'}`,
  );
  const { resource: limits, reload: reloadLimits } = useResource(
    (signal) => api.call(PAY_WITHDRAWAL_TIER_LIMITS, {}, { signal }),
    `verification-ladder-limits:${userId}`,
  );
  const limitsByTier = new Map<string, PayWithdrawalTierLimits['limits']>();
  if (limits.status === 'ready') for (const l of limits.data.limits) limitsByTier.set(l.tier, [...(limitsByTier.get(l.tier) ?? []), l]);
  const page = pageCopy.useCopy();
  const [shown, setShown] = useState<KycLadderLevel | null>(null);
  if (resource.status === 'loading')
    return (
      <Panel title={t('title')} headingId="verification-ladder-title">
        <Skel rows={3} />
      </Panel>
    );
  if (resource.status === 'failed')
    return (
      <Panel surface="ledger" title={t('title')} headingId="verification-ladder-title">
        <PLine>
          <Copy k="failedTitle" />
        </PLine>
        <Failure result={resource.failure} retry={reload} />
        {offered.length > 0 && (
          <PFoot>
            <Key variant="grey" disabled={verifyDisabled} onPress={() => onVerify(offered[0]!)}>
              {page.t('askLevel')}
            </Key>
          </PFoot>
        )}
      </Panel>
    );
  const ladder = resource.data;
  const feature = (rung: KycLadderRung, f: KycLadderFeatureState) => {
    const held = rank(rung.level) <= rank(ladder.held);
    const label =
      f.state === 'allowed'
        ? f.perOffer
          ? t('perOffer')
          : t(held ? 'held' : 'allowed')
        : f.state === 'needs_level'
          ? t('needsLevel', { level: t(f.level) })
          : t(blockedKey(f.code));
    return (
      <li
        key={f.feature}
        data-feature={f.feature}
        data-state={f.state}
        {...(f.state === 'needs_level' ? { 'data-needs': f.level } : {})}
        {...(f.state === 'blocked' ? { 'data-code': f.code } : {})}
      >
        <Copy k={f.feature} /> · {label}
      </li>
    );
  };
  const newlyAllowed = (i: number) => {
    const rung = ladder.levels[i]!;
    const below = ladder.levels[i - 1];
    const mine = rung.features.filter((f) => f.state === 'allowed' && !f.perOffer);
    const fresh = below ? mine.filter((f) => !below.features.some((b) => b.feature === f.feature && b.state === 'allowed')) : mine;
    return fresh.map((f) => t(f.feature)).join(', ');
  };
  const daily = (level: KycLadderLevel) => {
    if (limits.status !== 'ready') return null;
    const first = limitsByTier.get(level)?.[0];
    return first ? page.t('aDay', { asset: first.assetId, amount: num.coin(first.rolling24h) }) : null;
  };
  const review = (hours: number | null) =>
    hours === null ? page.t('notStated') : hours === 1 ? page.t('hourOne') : page.t('hours', { hours: String(hours) });
  const next = ladder.levels.find((rung) => rank(rung.level) > rank(ladder.held));
  return (
    <Panel surface="ledger" title={t('title')} headingId="verification-ladder-title">
      <ul className="app-rows app-ladder">
        {ladder.levels.map((rung, i) => {
          const held = rank(rung.level) <= rank(ladder.held);
          const sub = [newlyAllowed(i), daily(rung.level)].filter(Boolean).join(' · ');
          return (
            <li key={rung.level} data-testid="verification__rung" data-level={rung.level} aria-current={rung.current ? 'step' : undefined}>
              <Row
                lead={<Mark done={held} n={held ? undefined : i} />}
                name={<Copy k={rung.level} />}
                sub={sub || undefined}
                onPress={() => setShown(rung.level)}
                subApart
                trailing={
                  rung.current ? (
                    <span className="app-label app-t2">
                      <Copy k="yourLevel" />
                    </span>
                  ) : rank(rung.level) > rank(ladder.held) && offered.includes(rung.level) ? (
                    <Key variant="quiet" disabled={verifyDisabled} onPress={() => onVerify(rung.level)}>
                      <Copy k="verify" />
                    </Key>
                  ) : undefined
                }
              />
              {shown === rung.level && (
                <Sheet title={t(rung.level)} onClose={() => setShown(null)} test={false}>
                  <div className="app-details">
                    <h3 className="app-label">
                      <Copy k="unlocks" />
                    </h3>
                    <ul className="app-label app-t2">{rung.features.map((f) => feature(rung, f))}</ul>
                    <h3 className="app-label">
                      <Copy k="asks" />
                    </h3>
                    {rung.requirements.published ? (
                      <ul data-testid="verification__requirements" className="app-label app-t2" data-published="true">
                        {rung.requirements.keys.map((key) => (
                          <li key={key} data-requirement={key}>
                            <Copy k={key} />
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p data-testid="verification__requirements" className="app-label app-t2" data-published="false">
                        <Copy k="notPublished" />
                      </p>
                    )}
                    {rung.reviewHours === null ? (
                      <p data-testid="verification__review-time" className="app-label app-t2" data-stated="false">
                        <Copy k="noReviewTime" />{' '}
                        <a className="app-link" href="/support">
                          <Copy k="noReviewTimeHelp" />
                        </a>
                      </p>
                    ) : (
                      <p data-testid="verification__review-time" className="app-label app-t2" data-stated="true">
                        {rung.reviewHours === 1 ? (
                          <Copy k="reviewTimeOne" />
                        ) : (
                          <Copy k="reviewTime" params={{ hours: String(rung.reviewHours) }} />
                        )}
                      </p>
                    )}
                    <h3 className="app-label">
                      <Copy k="limitsTitle" />
                    </h3>
                    <div data-testid="verification__limits" data-level={rung.level} className="app-label app-t2">
                      {limits.status === 'loading' ? (
                        <p>
                          <Copy k="limitsReading" />
                        </p>
                      ) : limits.status === 'failed' ? (
                        <p data-limits="failed" data-code={limits.failure.code ?? limits.failure.reason}>
                          <Copy k="limitsFailed" />{' '}
                          <Key variant="quiet" onPress={reloadLimits}>
                            <Copy k="limitsRetry" />
                          </Key>
                        </p>
                      ) : limitsByTier.get(rung.level)?.length ? (
                        <>
                          <ul data-limits="set">
                            {limitsByTier.get(rung.level)!.map((l) => (
                              <li key={l.assetId}>
                                <Copy k="limitRow" params={{ asset: l.assetId, perTx: l.perTx, rolling: l.rolling24h }} />
                              </li>
                            ))}
                          </ul>
                          <p>
                            <Copy k={limits.data.enforced ? 'limitOthersRefused' : 'limitsNotApplied'} />
                          </p>
                        </>
                      ) : (
                        <>
                          <p data-limits="unset">
                            <Copy k="limitUnset" />
                          </p>
                          <p>
                            <Copy k={limits.data.enforced ? 'limitUnsetRefused' : 'limitsNotApplied'} />
                          </p>
                        </>
                      )}
                    </div>
                  </div>
                </Sheet>
              )}
            </li>
          );
        })}
      </ul>
      {next && (
        <div className="app-figwords">
          <Figures
            items={[
              {
                label: page.t('needs', { level: t(next.level) }),
                value: next.requirements.published ? next.requirements.keys.map((key) => t(key)).join(', ') : page.t('notPublished'),
              },
              { label: page.t('review'), value: review(next.reviewHours) },
            ]}
          />
        </div>
      )}
    </Panel>
  );
}
