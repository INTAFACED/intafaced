import { useId, useState, type ReactNode } from 'react';
import { Icon, Key, Pairs, PaneRow, PaneStack, Pane, Press, Stats, Workspace, type Stat } from '@intafaced/ui/app';
import type { KycLadderFeatureState, KycLadderLevel } from '@intafaced/contracts/identity-kyc-levels';
import { num } from '../../../data/figures';
import { usePreferences } from '../../../shared/preferences';
import { stamp } from '../../../shared/time';
import { PanelFail } from '../screen/hub';
import { LevelSheet, useLadderReads, type LadderReads } from '../VerificationLadder';
import { verificationCopy } from '../verification-copy';
import { verificationLadderCopy } from '../verification-ladder-copy';
import { verificationPageCopy } from '../verification-page-copy';
import type { VerificationRecord, VerificationStatus } from '../verification-guards';
import type { Resource } from '../../../shared/resource';
import { AccountDesk, levelWord } from './AccountDesk';
import { deskCopy } from './copy';
import { useAccountFacts } from './facts';
import { asCleared, newly, rank } from './ladder';

type Words = ReturnType<typeof verificationLadderCopy.useCopy>['t'];

function blocked(code: string): 'module_blocked' | 'region_blocked' | 'unavailable' {
  if (code === 'denied.module_blocked') return 'module_blocked';
  if (code === 'denied.region_blocked') return 'region_blocked';
  return 'unavailable';
}

function Cell({ f, held, owned, here, words }: { f: KycLadderFeatureState; held: boolean; owned: boolean; here: boolean; words: Words }) {
  const { t } = deskCopy.useCopy();
  if (f.state === 'allowed')
    return (
      <td data-state="allowed" data-here={here || undefined}>
        <span className="acc-yes">
          <Icon name="check" small />
          {f.perOffer ? words('perOffer') : t(held || owned ? 'matrixIncluded' : 'matrixUnlocks')}
        </span>
      </td>
    );
  if (f.state === 'needs_level')
    return (
      <td data-state="needs_level" data-here={here || undefined}>
        <span className="acc-no">{t('matrixNeeds', { level: words(f.level) })}</span>
      </td>
    );
  return (
    <td data-state="blocked" data-here={here || undefined}>
      <span className="acc-no">{words(blocked(f.code))}</span>
    </td>
  );
}

function LevelMatrix({
  reads,
  tradingOnly,
  offered,
  verifyDisabled,
  onVerify,
}: {
  reads: LadderReads;
  tradingOnly: boolean | undefined;
  offered: readonly KycLadderLevel[];
  verifyDisabled: boolean;
  onVerify: (level: KycLadderLevel) => void;
}) {
  const { t } = deskCopy.useCopy();
  const words = verificationLadderCopy.useCopy().t;
  const page = verificationPageCopy.useCopy().t;
  const [shown, setShown] = useState<KycLadderLevel | null>(null);
  const { resource, reload } = reads.ladder;
  const limits = reads.limits.resource;
  if (resource.status !== 'ready')
    return (
      <Pane title={words('title')} id="verification-ladder">
        {resource.status === 'loading' ? (
          <p className="acc-quiet">{t('reading')}</p>
        ) : (
          <PanelFail name={words('failedTitle')} failure={resource.failure} retry={reload} />
        )}
        {resource.status === 'failed' && offered.length > 0 ? (
          <Key variant="line" disabled={verifyDisabled} onPress={() => onVerify(offered[0]!)}>
            {page('askLevel')}
          </Key>
        ) : null}
      </Pane>
    );
  const ladder = asCleared(resource.data, tradingOnly);
  const features = ladder.levels[0]!.features.map((f) => f.feature);
  const heldRung = ladder.levels.find((rung) => rung.level === ladder.held);
  const owns = (feature: string) => heldRung?.features.some((f) => f.feature === feature && f.state === 'allowed') ?? false;
  const daily = (level: KycLadderLevel) => {
    if (limits.status === 'loading') return t('reading');
    if (limits.status === 'failed') return words('limitsFailed');
    const rows = reads.limitsByTier.get(level) ?? [];
    return rows.length === 0 ? words('limitUnset') : rows.map((row) => `${row.assetId} ${num.coin(row.rolling24h)}`).join(' · ');
  };
  return (
    <Pane
      title={words('title')}
      sub={ladder.regionResolved ? words('region', { region: ladder.region }) : undefined}
      flush
      id="verification-ladder"
    >
      <div className="acc-scroll">
        <table className="acc-table acc-matrix">
          <thead>
            <tr>
              <th scope="col">{t('matrixFeature')}</th>
              {ladder.levels.map((rung) => {
                const reached = rank(rung.level) <= rank(ladder.held);
                return (
                  <th
                    key={rung.level}
                    scope="col"
                    data-testid="verification__rung"
                    data-level={rung.level}
                    aria-current={rung.current ? 'step' : undefined}
                    data-reached={reached || undefined}
                  >
                    <Press className="acc-level" aria-haspopup="dialog" onClick={() => setShown(rung.level)}>
                      {words(rung.level)}
                    </Press>
                    {rung.current ? (
                      <span className="acc-here">{words('yourLevel')}</span>
                    ) : rank(rung.level) > rank(ladder.held) && offered.includes(rung.level) ? (
                      <Key variant="quiet" disabled={verifyDisabled} onPress={() => onVerify(rung.level)}>
                        {words('verify')}
                      </Key>
                    ) : reached ? (
                      <span className="acc-quiet">{t('matrixReached')}</span>
                    ) : null}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {features.map((feature) => (
              <tr key={feature}>
                <th scope="row">{feature === 'deposit' ? t('matrixDeposit') : words(feature)}</th>
                {ladder.levels.map((rung) => {
                  const f = rung.features.find((each) => each.feature === feature);
                  return f ? (
                    <Cell
                      key={rung.level}
                      f={f}
                      held={rank(rung.level) <= rank(ladder.held)}
                      owned={owns(feature)}
                      here={rung.current}
                      words={words}
                    />
                  ) : (
                    <td key={rung.level} data-here={rung.current || undefined} />
                  );
                })}
              </tr>
            ))}
            <tr>
              <th scope="row">{t('matrixLimit')}</th>
              {ladder.levels.map((rung) => (
                <td key={rung.level} className="app-num" data-here={rung.current || undefined}>
                  {rung.level === 'none' ? words('limitUnset') : daily(rung.level)}
                </td>
              ))}
            </tr>
            <tr className="acc-wrap">
              <th scope="row">{t('matrixAsks')}</th>
              {ladder.levels.map((rung) => (
                <td key={rung.level} data-here={rung.current || undefined}>
                  {rung.requirements.published ? rung.requirements.keys.map((key) => words(key)).join(', ') : page('notPublished')}
                </td>
              ))}
            </tr>
            <tr>
              <th scope="row">{t('matrixReview')}</th>
              {ladder.levels.map((rung) => (
                <td key={rung.level} data-here={rung.current || undefined}>
                  {rung.reviewHours === null
                    ? page('notStated')
                    : rung.reviewHours === 1
                      ? page('hourOne')
                      : page('hours', { hours: String(rung.reviewHours) })}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      {ladder.levels.map((rung) =>
        shown === rung.level ? (
          <LevelSheet key={rung.level} rung={rung} held={ladder.held} reads={reads} onClose={() => setShown(null)} />
        ) : null,
      )}
    </Pane>
  );
}

function LatestRequest({
  latest,
  unknown,
  onRequests,
}: {
  latest: VerificationRecord | null;
  unknown: string | null;
  onRequests: () => void;
}) {
  const { t } = deskCopy.useCopy();
  const record = verificationCopy.useCopy();
  const { timeZone } = usePreferences();
  const when = (value: string | null) =>
    value ? (
      <time dateTime={value} lang={record.requestedLocale}>
        {stamp(value, timeZone)}
      </time>
    ) : (
      t('latestNever')
    );
  return (
    <Pane
      title={t('latestRequest')}
      tools={
        <Key variant="quiet" onPress={onRequests}>
          {t('allRequests')}
        </Key>
      }
    >
      {latest ? (
        <Pairs
          label={t('latestRequest')}
          items={[
            {
              key: 'level',
              label: t('latestLevel'),
              value: (
                <>
                  {record.t(latest.tier)} · <span lang="zxx">{latest.jurisdiction}</span>
                </>
              ),
            },
            { key: 'status', label: t('latestStatus'), value: record.t(latest.status) },
            { key: 'sent', label: t('latestSent'), value: when(latest.createdAt) },
            { key: 'decided', label: t('latestDecided'), value: when(latest.reviewedAt) },
            { key: 'expires', label: t('latestExpires'), value: when(latest.expiresAt) },
          ]}
        />
      ) : (
        <p className="acc-quiet">{unknown ?? t('noRequest')}</p>
      )}
    </Pane>
  );
}

export function VerificationDesk({
  status,
  offered,
  verifyDisabled,
  onVerify,
  onRequests,
  title,
  words,
  aside,
  bank,
  capabilities,
  documents,
  guided,
}: {
  status: { resource: Resource<VerificationStatus>; reload: () => void };
  offered: readonly KycLadderLevel[];
  verifyDisabled: boolean;
  onVerify: (level: KycLadderLevel) => void;
  onRequests: () => void;
  title: string;
  words: string;
  aside: string;
  bank: (line: string | null) => ReactNode;
  capabilities: ReactNode;
  documents: ReactNode;
  guided: ReactNode;
}) {
  const { t } = deskCopy.useCopy();
  const ladderWords = verificationLadderCopy.useCopy().t;
  const page = verificationPageCopy.useCopy().t;
  const heading = useId();
  const facts = useAccountFacts(status);
  const ready = status.resource.status === 'ready' ? status.resource.data : null;
  const reads = useLadderReads(ready ? ready.tier : null);
  const ladder = reads.ladder.resource.status === 'ready' ? asCleared(reads.ladder.resource.data, ready?.tradingOnly) : null;
  const next = ladder?.levels.find((rung) => rank(rung.level) > rank(ladder.held));
  const pending = ready?.records.find((row) => row.status === 'pending') ?? null;
  const adds = ladder && next ? newly(ladder, next.level, ladderWords) : null;
  const bankLine =
    adds === null || !next
      ? null
      : adds
        ? t('bankAdds', { level: ladderWords(next.level), features: adds })
        : t('bankAddsNone', { level: ladderWords(next.level) });
  const unknown = status.resource.status === 'failed' ? t('unread') : t('reading');
  const stats: Stat[] = [
    {
      key: 'level',
      label: page('yourLevel'),
      value: ready ? (levelWord(facts.level.resource, t) ?? ladderWords(ready.tier)) : unknown,
      sub: pending ? page('underReview') : ready && ready.tier !== 'none' ? page('verified') : undefined,
    },
    {
      key: 'next',
      label: t('levelNext'),
      value: ladder ? (next ? ladderWords(next.level) : t('levelTop')) : unknown,
    },
    {
      key: 'needs',
      label: t('levelNeeds'),
      value: !ladder
        ? unknown
        : next?.requirements.published
          ? t('needsCount', { count: next.requirements.keys.length })
          : page('notPublished'),
    },
    {
      key: 'review',
      label: t('levelReview'),
      value:
        !ladder || !next
          ? ladder
            ? page('notStated')
            : unknown
          : next.reviewHours === null
            ? page('notStated')
            : page('hours', { hours: String(next.reviewHours) }),
    },
    {
      key: 'requests',
      label: t('levelRequests'),
      value: ready ? (ready.records.length === 0 ? t('requestsNone') : t('requestsCount', { count: ready.records.length })) : unknown,
    },
  ];
  return (
    <AccountDesk here="verification" facts={facts}>
      <Workspace scroll label={title}>
        <section className="acc-head" aria-labelledby={heading}>
          <div className="acc-head__who">
            <span className="acc-disc" aria-hidden="true">
              <Icon name="check" small />
            </span>
            <div className="acc-head__names">
              <h1 className="app-title" id={heading}>
                {title}
              </h1>
              <p>{words}</p>
            </div>
            <div className="acc-head__tags">
              <span className="acc-quiet">{aside}</span>
            </div>
          </div>
          <Stats items={stats} label={title} />
        </section>
        <PaneRow cols="var(--acc-status) minmax(0, 1fr)">
          <div className="acc-old acc-column">
            {bank(bankLine)}
            {capabilities}
            {documents}
          </div>
          <PaneStack>
            <LevelMatrix
              reads={reads}
              tradingOnly={ready?.tradingOnly}
              offered={offered}
              verifyDisabled={verifyDisabled}
              onVerify={onVerify}
            />
            <PaneRow cols="minmax(0, 1.25fr) minmax(0, 1fr)">
              <div className="acc-old">{guided}</div>
              <LatestRequest latest={ready?.records[0] ?? null} unknown={ready ? null : unknown} onRequests={onRequests} />
            </PaneRow>
          </PaneStack>
        </PaneRow>
      </Workspace>
    </AccountDesk>
  );
}
