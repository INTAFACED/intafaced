import { useRef, useState } from 'react';
import {
  type AcademyAuthoredCourseEnrolment,
  type AcademyEnrolmentClosedReason,
  type AcademyEnrolmentTrack,
} from '@intafaced/contracts/academy-catalogue';
import type { ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Button, Radio } from '@intafaced/ui/lit';
import { usePreferences } from '../../shared/preferences';
import { useApi, useSession } from '../session';
import { leaveReceipt } from './academy-flows';
import { academyLmsCopy as copy } from './academy-lms-copy';
import { formatDay } from './academy-lms';
import { AcademyRefusal } from './academy-refusal';
import { KitGuardedButton as GuardedButton } from './academy-guarded';
import { ServiceOffNote as ServiceOffNotice } from './service-off-note';
import { Waiting } from './volt-parts';
import { ACADEMY_LEAVE_AUTHORED_COURSE } from '@intafaced/contracts/academy-leave-authored-course-procedures';
import { ACADEMY_AUTHORED_COURSE_ENROLMENT } from '@intafaced/contracts/academy-authored-course-enrolment-procedures';
import { ACADEMY_COURSE_ENROLMENT } from '@intafaced/contracts/academy-course-enrolment-procedures';
import { ACADEMY_ENROL_AUTHORED_COURSE } from '@intafaced/contracts/academy-enrol-authored-course-procedures';
import { ACADEMY_ENROL_COURSE } from '@intafaced/contracts/academy-enrol-course-procedures';
import { callAs } from '../../shared/api';
import { ACADEMY_LEAVE_CERT_PATH } from '@intafaced/contracts/academy-leave-cert-path-procedures';

type Failure = Extract<ApiResult<never>, { ok: false }>;
type T = (typeof copy)['t'];

const CLOSED_KEYS = {
  unpublished: 'closedUnpublished',
  hidden: 'closedHidden',
  no_price: 'closedNoPrice',
  window_not_started: 'closedWindowNotStarted',
  window_ended: 'closedWindowEnded',
  full: 'closedFull',
  payments_off: 'closedPaymentsOff',
} as const satisfies Record<AcademyEnrolmentClosedReason, string>;
const TRACK_KEYS = { audit: 'trackAudit', certificate: 'trackCertificate' } as const satisfies Record<AcademyEnrolmentTrack, string>;

const closedReasonText = (t: T, reason: AcademyEnrolmentClosedReason) => t(CLOSED_KEYS[reason]);

export function AcademyCourseEnrol({
  slug,
  source = 'path',
  onSettled,
}: {
  slug: string;
  source?: 'path' | 'authored';
  onSettled?: () => void;
}) {
  const api = useApi();
  const { userId } = useSession();
  const authored = source === 'authored';
  const terms = useResource(
    (signal) =>
      authored
        ? api.call(ACADEMY_AUTHORED_COURSE_ENROLMENT, { slug }, { signal })
        : api.call(ACADEMY_COURSE_ENROLMENT, { slug }, { signal }),
    `course-enrolment:${source}:${slug}`,
  );
  const [sending, setSending] = useState(false);
  const inFlight = useRef(false);
  const [refusal, setRefusal] = useState<{ kind: 'enrol' | 'leave'; failure: Failure } | null>(null);
  const send = async (kind: 'enrol' | 'leave', request: () => Promise<ApiResult<unknown>>) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setRefusal(null);
    let settled = false;
    try {
      const sent = await request();
      if (!sent.ok) setRefusal({ kind, failure: sent });
      settled = sent.ok;
    } finally {
      inFlight.current = false;
      setSending(false);
      terms.reload();
      if (settled) onSettled?.();
    }
  };
  const enrol = (track: AcademyEnrolmentTrack) =>
    send('enrol', () =>
      authored ? api.call(ACADEMY_ENROL_AUTHORED_COURSE, { slug, track }) : api.call(ACADEMY_ENROL_COURSE, { slug, track }),
    );
  const leave = (enrolledAt: string) =>
    send('leave', () =>
      authored
        ? api.call(ACADEMY_LEAVE_AUTHORED_COURSE, { slug, enrolledAt })
        : callAs(
            api,
            ACADEMY_LEAVE_CERT_PATH,
            { pathSlug: slug, clientRequestId: `leave:${slug}:${enrolledAt}` },
            leaveReceipt(userId, slug),
          ),
    );
  if (terms.resource.status === 'loading') return <Waiting />;
  if (terms.resource.status === 'failed')
    return (
      <>
        {refusal && <AcademyRefusal failure={refusal.failure} />}
        <AcademyRefusal failure={terms.resource.failure} retry={terms.reload} />
      </>
    );
  return (
    <CourseEnrolView
      terms={terms.resource.data}
      sending={sending}
      refusal={refusal}
      onEnrol={enrol}
      onLeave={leave}
      selectClosed={authored}
    />
  );
}

function CourseEnrolView({
  terms,
  sending,
  refusal,
  onEnrol,
  onLeave,
  selectClosed = false,
}: {
  terms: AcademyAuthoredCourseEnrolment;
  sending: boolean;
  refusal: { kind: 'enrol' | 'leave'; failure: Failure } | null;
  onEnrol: (track: AcademyEnrolmentTrack) => void;
  onLeave: (enrolledAt: string) => void;
  selectClosed?: boolean;
}) {
  const { t, Copy } = copy.useCopy();
  const { language } = usePreferences();
  const openTracks = terms.tracks.filter((row) => row.closed === null);
  const [confirmingLeave, setConfirmingLeave] = useState(false);
  const [picked, setPicked] = useState<AcademyEnrolmentTrack | null>(null);
  const choosable = (row: { closed: string | null }) => row.closed === null || (selectClosed && row.closed === 'no_price');
  const pickedClosed = selectClosed ? (terms.tracks.find((row) => row.track === picked && row.closed === 'no_price') ?? null) : null;
  const chosen = pickedClosed?.track ?? openTracks.find((row) => row.track === picked)?.track ?? openTracks[0]?.track ?? null;
  const enrolled = terms.enrolment;
  const reason = terms.closed
    ? closedReasonText(t, terms.closed)
    : chosen === null
      ? t('enrolChooseTrack')
      : pickedClosed
        ? t('enrolRefusedNoPrice')
        : sending
          ? t('enrolSending')
          : null;
  return (
    <div className="lt-stack" data-academy-enrol={terms.slug}>
      <dl className="lt-kv">
        <div>
          <dt>
            <Copy k="enrolStart" />
          </dt>
          <dd>
            {terms.startsAt ? (
              <time dateTime={terms.startsAt}>
                <Copy k="enrolOpensOn" params={{ date: formatDay(terms.startsAt, language) }} />
              </time>
            ) : (
              <Copy k="enrolSelfPaced" />
            )}
          </dd>
        </div>
        <div>
          <dt>
            <Copy k="enrolSeats" />
          </dt>
          <dd>
            {terms.seatCap === null || terms.seatsRemaining === null ? (
              <Copy k="enrolSeatsNotSet" />
            ) : (
              <Copy k="enrolSeatsLeft" params={{ remaining: terms.seatsRemaining, cap: terms.seatCap }} />
            )}
          </dd>
        </div>
      </dl>
      {enrolled ? (
        <>
          <p role="status">
            <time dateTime={enrolled.enrolledAt}>
              <Copy k="enrolledOnTrack" params={{ track: t(TRACK_KEYS[enrolled.track]), date: formatDay(enrolled.enrolledAt, language) }} />
            </time>
          </p>
          {terms.activationMail && <ServiceOffNotice code={terms.activationMail} action={t('enrolActivationMail')} role="status" />}
          {confirmingLeave ? (
            <div className="lt-stack" role="group" aria-label={t('courseLeave')}>
              <p>
                <Copy k="courseLeaveNote" />
              </p>
              <GuardedButton
                reason={sending ? t('courseLeaving') : null}
                reasonId={`academy-leave-${terms.slug}-reason`}
                onClick={() => {
                  setConfirmingLeave(false);
                  onLeave(enrolled.enrolledAt);
                }}
              >
                <Copy k="courseLeaveConfirm" />
              </GuardedButton>
              <Button tone="secondary" onClick={() => setConfirmingLeave(false)}>
                <Copy k="courseLeaveKeep" />
              </Button>
            </div>
          ) : (
            <GuardedButton
              variant="secondary"
              reason={sending ? t('courseLeaving') : null}
              reasonId={`academy-leave-${terms.slug}-reason`}
              onClick={() => setConfirmingLeave(true)}
            >
              <Copy k="courseLeave" />
            </GuardedButton>
          )}
        </>
      ) : (
        <>
          <fieldset className="lt-stack">
            <legend>
              <Copy k="enrolTracks" />
            </legend>
            {terms.tracks.map((row) => {
              const id = `academy-enrol-${terms.slug}-${row.track}`;
              return (
                <div key={row.track}>
                  <Radio
                    id={id}
                    name={`academy-enrol-${terms.slug}`}
                    value={row.track}
                    checked={chosen === row.track}
                    disabled={!choosable(row) || terms.closed !== null}
                    aria-describedby={row.closed ? `${id}-closed` : undefined}
                    onSelect={() => setPicked(row.track)}
                  >
                    {t(TRACK_KEYS[row.track])}
                    {row.free && (
                      <span className="lt-hint">
                        {' · '}
                        <Copy k="trackFree" />
                      </span>
                    )}
                  </Radio>
                  {row.closed && (
                    <small id={`${id}-closed`} className="lt-hint">
                      {' '}
                      {closedReasonText(t, row.closed)}
                    </small>
                  )}
                </div>
              );
            })}
          </fieldset>
          <GuardedButton reason={reason} reasonId={`academy-enrol-${terms.slug}-reason`} onClick={() => chosen && onEnrol(chosen)}>
            <Copy k="enrolNow" />
          </GuardedButton>
        </>
      )}
      {refusal && (refusal.kind === 'enrol') === !enrolled && <AcademyRefusal failure={refusal.failure} />}
    </div>
  );
}
