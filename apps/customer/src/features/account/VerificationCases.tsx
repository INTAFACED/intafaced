import { useState } from 'react';
import { Icon, Key, Note, Panel, PFoot, PLine, Row, Skel, StatusWord } from '@intafaced/ui/app';
import { type KycCase, type KycCaseState } from '@intafaced/contracts/identity-kyc-cases';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { Failure } from './kit-parts';
import { usePreferences } from '../../shared/preferences';
import { stamp } from '../../shared/time';
import { verificationCasesCopy as copy } from './verification-cases-copy';
import { IDENTITY_KYC_HISTORY } from '@intafaced/contracts/identity-kyc-procedures';

type Tier = KycCase['tier'];
const PAGE = 10;
const toneOf: Record<KycCaseState, 'waiting' | 'done' | 'plain'> = {
  submitted: 'waiting',
  approved: 'done',
  rejected: 'plain',
  expired: 'plain',
};

export function VerificationCases({
  recordsKey,
  offered,
  resubmitDisabled,
  onResubmit,
  onOpen,
}: {
  recordsKey: string;
  offered: readonly Tier[];
  resubmitDisabled: boolean;
  onResubmit: (tier: Tier) => void;
  onOpen?: () => void;
}) {
  const { api, userId } = useSession();
  const { t, Copy, requestedLocale } = copy.useCopy();
  const { timeZone } = usePreferences();
  const [limit, setLimit] = useState(PAGE);
  const { resource, reload } = useResource(
    (signal) => api.call(IDENTITY_KYC_HISTORY, { limit }, { signal }),
    `verification-cases:${userId}:${limit}:${recordsKey}`,
  );
  const time = (iso: string) => (
    <time dateTime={iso} lang={requestedLocale}>
      {stamp(iso, timeZone)}
    </time>
  );
  const body = () => {
    if (resource.status === 'loading') return <Skel rows={2} />;
    if (resource.status === 'failed')
      return (
        <>
          <PLine>
            <Copy k="failedTitle" />
          </PLine>
          <Failure result={resource.failure} retry={reload} />
        </>
      );
    const { cases } = resource.data;
    if (cases.length === 0)
      return (
        <Note
          name={t('empty')}
          sub={
            <>
              <Copy k="intro" />
            </>
          }
        />
      );
    const newest = cases[0]!;
    return (
      <>
        <ol className="app-rows">
          {cases.map((c) => (
            <li key={c.id} data-testid="verification__case" data-case={c.id} data-state={c.state}>
              <Row
                lead={<Icon name="book" small />}
                name={
                  <>
                    <Copy k={c.tier} /> · <span lang="zxx">{c.jurisdiction}</span>
                  </>
                }
                sub={
                  <ol className="app-inline" data-testid="verification__case-steps" aria-label={t('stepsTitle')}>
                    {c.history.map((step) => (
                      <li key={step.version} data-state={step.state}>
                        <Copy k={`step_${step.state}`} /> · {time(step.at)}
                      </li>
                    ))}
                  </ol>
                }
                trailing={<StatusWord tone={toneOf[c.state]}>{t(c.state)}</StatusWord>}
                {...(onOpen ? { onPress: onOpen, subApart: true, chevron: true } : {})}
              />
              {c.followsCaseId && (
                <PLine>
                  <span data-testid="verification__case-follows">
                    <Copy k="follows" />
                  </span>
                </PLine>
              )}
              {c.state === 'rejected' && (
                <div className="app-pline" data-testid="verification__case-reason" data-reason={c.reason?.code ?? ''}>
                  {c.reason === null ? (
                    <p>
                      <Copy k="reasonMissing" />
                    </p>
                  ) : c.reason.text === null ? (
                    <>
                      <p>
                        <Copy k="reasonCode" params={{ code: c.reason.code }} />
                      </p>
                      <p className="app-label app-t2">
                        <Copy k="reasonCodeUnlisted" />
                      </p>
                    </>
                  ) : (
                    <>
                      <p data-testid="verification__case-reason-text">
                        <Copy k="reason" params={{ text: c.reason.text }} />
                      </p>
                      {c.reason.guidance && (
                        <p className="app-label app-t2" data-testid="verification__case-guidance">
                          <Copy k="whatToDo" params={{ text: c.reason.guidance }} />
                        </p>
                      )}
                    </>
                  )}
                  {c.note && (
                    <p className="app-label app-t2">
                      <Copy k="note" params={{ text: c.note }} />
                    </p>
                  )}
                  {c.id === newest.id && offered.includes(c.tier) && (
                    <PFoot bare>
                      <Key variant="grey" disabled={resubmitDisabled} onPress={() => onResubmit(c.tier)}>
                        <Copy k="resubmit" />
                      </Key>
                      <span className="app-label app-t2">
                        <Copy k="resubmitHelp" />
                      </span>
                    </PFoot>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
        {cases.length === limit && limit < 200 && (
          <PFoot>
            <Key variant="quiet" onPress={() => setLimit((value) => Math.min(200, value + PAGE))}>
              <Copy k="more" />
            </Key>
          </PFoot>
        )}
      </>
    );
  };
  return (
    <Panel title={t('title')} headingId="verification-cases-title">
      {body()}
    </Panel>
  );
}
