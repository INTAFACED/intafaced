import { useState, type FormEvent } from 'react';
import { IDENTITY_AUTH_SELF_FREEZE } from '@intafaced/contracts/identity-auth-procedures';
import { IDENTITY_LIST_SESSIONS } from '@intafaced/contracts/identity-list-sessions-procedures';
import { IDENTITY_SELF_FREEZE_MANAGE_WAIT } from '@intafaced/contracts/identity-self-freeze-manage-procedures';
import type { ProcedureOutput } from '@intafaced/contracts/procedure';
import { Door, ErrLine, Icon, Key, Lines, Sheet, SheetFootEnd, TextField, What } from '@intafaced/ui/app';
import type { ApiResult } from '../../shared/api';
import { useFailureWords } from '../../shared/failure-words';
import { useMounted } from '../../shared/outside';
import { useResource } from '../../shared/resource';
import { readAgentConnections } from '../more';
import { requestOwnerPasskey, useSession, type PasskeyAssertion } from '../session';
import { byFamily } from './devices-api';
import { FREEZE_REFUSAL_KEYS } from './self-freeze';
import { freezeSheetCopy } from './freeze-sheet-copy';
import { selfFreezeCopy } from './self-freeze-copy';

const HOUR = 3_600;
const SESSIONS = 200;
const FORM = 'freeze-sheet';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function FreezeSheet({ onClose }: { onClose: () => void }) {
  const { t } = freezeSheetCopy.useCopy();
  const freeze = selfFreezeCopy.useCopy();
  const failureWords = useFailureWords();
  const { api, userId } = useSession();
  const mounted = useMounted();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [byPassword, setByPassword] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const sessions = useResource<ProcedureOutput<typeof IDENTITY_LIST_SESSIONS>>(
    (signal) =>
      userId
        ? api.call(IDENTITY_LIST_SESSIONS, { userId, limit: SESSIONS }, { signal })
        : Promise.resolve({ ok: true as const, data: { userId: '', sessions: [], nextCursor: null } }),
    `freeze-sheet:sessions:${userId ?? 'out'}`,
  ).resource;
  const agents = useResource((signal) => readAgentConnections(api, signal), `freeze-sheet:agents:${userId ?? 'out'}`).resource;
  const wait = useResource((signal) => api.call(IDENTITY_SELF_FREEZE_MANAGE_WAIT, undefined, { signal }), 'freeze-sheet:wait').resource;
  const seconds = wait.status === 'ready' ? wait.data.waitSeconds : null;
  const counted = (read: { status: string }, count: () => number) =>
    read.status === 'ready' ? <span className="app-num">{count()}</span> : read.status === 'failed' ? t('unread') : '…';

  const wordsOf = (failure: Failed) => {
    const known = failure.code ? FREEZE_REFUSAL_KEYS[failure.code] : undefined;
    return known ? freeze.t(known as 'refusedPassword') : failureWords(failure).body;
  };

  async function send(proof: { password: string } | { passkey: PasskeyAssertion }) {
    const answer = await api.call(IDENTITY_AUTH_SELF_FREEZE, { reason: 'compromise', ...proof });
    if (!mounted.current) return;
    if (answer.ok) return setDone(true);
    setProblem(wordsOf(answer));
  }

  async function once(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  const withPasskey = () =>
    once(async () => {
      const answer = await requestOwnerPasskey(api);
      if (!mounted.current) return;
      if (answer.ok) return send({ passkey: answer.data });
      setProblem(t('noPasskey'));
      setByPassword(true);
    });

  function withPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const password = String(new FormData(form).get('freeze-password') ?? '');
    if (password.length === 0) return setProblem(freeze.t('passwordNeeded'));
    form.reset();
    void once(() => send({ password }));
  }

  const mark = (
    <span className="app-receipt__mark" aria-hidden="true">
      <Icon name="freeze" />
    </span>
  );
  if (done)
    return (
      <Sheet title={t('title')} onClose={onClose}>
        <div className="app-receipt" role="status">
          {mark}
          <h3 className="app-title">{freeze.t('frozenNote')}</h3>
          <p className="app-label app-t2">{freeze.t('walletBody')}</p>
        </div>
      </Sheet>
    );
  const unfreeze =
    wait.status === 'loading' ? '…' : seconds === null ? t('liftUnset') : t('liftAfter', { hours: String(Math.ceil(seconds / HOUR)) });
  return (
    <Sheet title={t('title')} onClose={onClose}>
      <div className="app-receipt">
        {mark}
        <h3 className="app-title">{t('ask')}</h3>
        <p className="app-label app-t2">{t('body')}</p>
      </div>
      <div className="app-box">
        <Lines
          lines={[
            {
              label: t('sessions'),
              value: counted(sessions, () => (sessions.status === 'ready' ? byFamily(sessions.data.sessions).length : 0)),
            },
            { label: t('agents'), value: counted(agents, () => (agents.status === 'ready' ? agents.data.connections.length : 0)) },
            { label: t('money'), value: t('moneyStays') },
          ]}
        />
      </div>
      {byPassword ? (
        <form id={FORM} method="post" onSubmit={withPassword} noValidate>
          <TextField
            label={freeze.t('passwordField')}
            name="freeze-password"
            type="password"
            autoComplete="current-password"
            disabled={busy}
            data-security-sensitive="true"
          />
        </form>
      ) : (
        <Door onPress={() => setByPassword(true)}>{t('usePassword')}</Door>
      )}
      {problem && <ErrLine>{problem}</ErrLine>}
      <SheetFootEnd what={<What label={t('lift')} value={unfreeze} words />}>
        {byPassword ? (
          <Key variant="lime" type="submit" form={FORM} disabled={busy}>
            <Icon name="freeze" small />
            {busy ? freeze.t('working') : t('go')}
          </Key>
        ) : (
          <Key variant="lime" disabled={busy} onClick={() => void withPasskey()}>
            <Icon name="freeze" small />
            {busy ? freeze.t('working') : t('go')}
          </Key>
        )}
      </SheetFootEnd>
    </Sheet>
  );
}
