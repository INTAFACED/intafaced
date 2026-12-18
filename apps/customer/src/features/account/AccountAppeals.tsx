import { useRef, useState, type FormEvent } from 'react';
import type { AccountRestriction } from '@intafaced/contracts/identity-account-status';
import { IDENTITY_ACCOUNT_APPEAL_MINE, IDENTITY_ACCOUNT_APPEAL_SUBMIT } from '@intafaced/contracts/identity-account-appeal-procedures';
import { APPEAL_TEXT_MAX, type Appeal } from '@intafaced/contracts/identity-appeals';
import { Fields, Key, PFoot, PLine, Row, TextAreaField } from '@intafaced/ui/app';
import { dates } from '../../data';
import { useMounted } from '../../shared/outside';
import { usePreferences } from '../../shared/preferences';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';
import { appealsCopy as copy } from './appeals-copy';
import { Failure, Loading } from '../../shared/app-feedback';

const APPEALABLE = new Set<AccountRestriction['kind']>(['trading_restricted']);
const OPEN = new Set<Appeal['status']>(['submitted', 'in_review']);
const REFUSALS = new Set([
  'identity.appeal_open',
  'identity.appeal_window_unset',
  'identity.appeal_window_closed',
  'identity.appeal_no_restriction',
  'identity.appeal_setter_unknown',
  'identity.appeal_request_conflict',
]);

export function AccountAppeals({ restrictions }: { restrictions: readonly AccountRestriction[] }) {
  const { api, userId } = useSession();
  const { t, Copy } = copy.useCopy();
  const { timeZone } = usePreferences();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [empty, setEmpty] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const requestKey = useRef<string>(crypto.randomUUID());
  const mounted = useMounted();
  const appealable = restrictions.find((r) => APPEALABLE.has(r.kind));
  const { resource, reload } = useResource(
    (signal) =>
      userId ? api.call(IDENTITY_ACCOUNT_APPEAL_MINE, undefined, { signal }) : Promise.resolve({ ok: true as const, data: null }),
    `account-appeals:${userId}`,
  );

  if (resource.status === 'loading') return <Loading />;
  if (resource.status === 'failed' && resource.failure.code === 'identity.delegated_refused') return null;
  if (resource.status === 'failed')
    return (
      <section data-testid="account-appeals">
        <h3 className="app-subhead">
          <Copy k="readFailed" />
        </h3>
        <Failure result={resource.failure} retry={reload} />
      </section>
    );
  const mine = resource.data;
  if (!mine || (!appealable && mine.appeals.length === 0)) return null;
  const openOne = mine.appeals.some((a) => OPEN.has(a.status));

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !appealable) return;
    const words = text.trim();
    if (words.length === 0) return setEmpty(true);
    setEmpty(false);
    setBusy(true);
    setRefusal(null);
    setNote(null);
    try {
      const answer = await api.call(IDENTITY_ACCOUNT_APPEAL_SUBMIT, {
        restriction: 'trading_restricted',
        text: words,
        clientRequestId: requestKey.current,
      });
      if (!mounted.current) return;
      if (!answer.ok) {
        setRefusal(answer.code ?? 'unknown');
        reload();
        return;
      }
      requestKey.current = crypto.randomUUID();
      setText('');
      setNote(t('sent'));
      reload();
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  return (
    <section aria-labelledby="account-appeals-title" data-testid="account-appeals">
      <h3 id="account-appeals-title" className="app-subhead">
        <Copy k="title" />
      </h3>
      <PLine>
        <Copy k="intro" />
      </PLine>
      {mine.windowDays === null ? (
        <PLine>
          <span data-testid="account-appeals__closed" data-code="identity.appeal_window_unset">
            <Copy k="windowUnset" />{' '}
            <small className="app-mono" lang="zxx">
              identity.appeal_window_unset
            </small>
          </span>
        </PLine>
      ) : (
        <PLine>
          <Copy k="windowDays" params={{ days: String(mine.windowDays) }} />
        </PLine>
      )}
      {appealable && mine.windowDays !== null && !openOne && (
        <form onSubmit={(e) => void send(e)} data-testid="account-appeals__form" noValidate>
          <div className="app-panel__body">
            <Fields>
              <TextAreaField
                label={<Copy k="textLabel" />}
                hint={<Copy k="textHint" params={{ max: String(APPEAL_TEXT_MAX) }} />}
                maxLength={APPEAL_TEXT_MAX}
                value={text}
                onChange={(event) => setText(event.target.value)}
                bad={empty}
                aria-invalid={empty || undefined}
              />
            </Fields>
            {empty && (
              <p className="app-label" role="alert">
                <Copy k="textEmpty" />
              </p>
            )}
          </div>
          <PFoot>
            <Key variant="grey" type="submit" disabled={busy}>
              <Copy k={busy ? 'sending' : 'send'} />
            </Key>
          </PFoot>
        </form>
      )}
      {refusal && (
        <PLine>
          <span role="alert" data-testid="account-appeals__refused" data-code={refusal}>
            {REFUSALS.has(refusal) ? t(`refused_${refusal}` as never) : t('refusedOther')}{' '}
            <small className="app-mono" lang="zxx">
              {refusal}
            </small>
          </span>
        </PLine>
      )}
      {note && (
        <PLine>
          <span role="status">{note}</span>
        </PLine>
      )}
      {mine.appeals.length > 0 && (
        <>
          <h4 className="app-subhead">
            <Copy k="listTitle" />
          </h4>
          <ul className="app-rows" data-testid="account-appeals__list">
            {mine.appeals.map((a) => (
              <li key={a.id} data-testid="account-appeals__appeal" data-status={a.status} data-reason={a.decision?.reason.code ?? ''}>
                <Row
                  name={<strong>{t(`status_${a.status}`)}</strong>}
                  sub={
                    <>
                      <Copy k="submittedAt" params={{ time: dates.stamp(a.submittedAt, timeZone) }} />{' '}
                      {a.decidedAt && <Copy k="decidedAt" params={{ time: dates.stamp(a.decidedAt, timeZone) }} />}
                      {a.decision && (
                        <span data-testid="account-appeals__decision">
                          {' '}
                          {a.decision.reason.text ?? t('decisionUnlisted')}{' '}
                          {a.decision.reason.guidance && <Copy k="decisionNext" params={{ guidance: a.decision.reason.guidance }} />}
                        </span>
                      )}
                    </>
                  }
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
