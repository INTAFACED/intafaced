import { useId, useRef, useState, type FormEvent, type Ref } from 'react';
import { SUPPORT_GUEST_CREATE } from '@intafaced/contracts/support-guest-create-procedures';
import { IDENTITY_SUPPORT_RECOVERY_REDEEM } from '@intafaced/contracts/identity-support-recovery-procedures';
import { useMounted } from '../../shared/outside';
import {
  CardNote,
  Door,
  Fields,
  Icon,
  Key,
  Lines,
  Mono,
  Row,
  Rows,
  StateCard,
  TextAreaField,
  TextField,
  type Line,
} from '@intafaced/ui/app';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { FailureNote } from '../../shared/failure-note';
import { usePreferences } from '../../shared/preferences';
import { stamp } from '../../shared/time';
import { CardRefusal, GetBackInCard } from './GetBackInFrame';
import { maskedEmail, validEmail, windowWords } from './password-recovery';
import { recoveryCopy } from './password-recovery-copy';
import { supportRecoveryCopy } from './support-recovery-copy';
import { RefusalReference } from '../../shared/refusal-reference';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

const PARTS = ['locked-out', 'recovery-link', 'appeal', 'handle', 'second-step'] as const;
export type GetBackInPart = (typeof PARTS)[number];

export function getBackInPart(search: string): GetBackInPart | undefined {
  const at = new URLSearchParams(search).get('at');
  return PARTS.find((part) => part === at);
}

export function getBackInHref(search: string, part?: GetBackInPart): string {
  const kept = new URLSearchParams(search);
  for (const name of ['at', 'code', 'token']) kept.delete(name);
  if (part) kept.set('at', part);
  return `/findPwd${kept.size ? `?${kept}` : ''}`;
}

export function DeadLink({ kind, codeSeconds, onNew }: { kind: 'reset' | 'recovery'; codeSeconds: number | null; onNew: () => void }) {
  const { t } = recoveryCopy.useCopy();
  const title = useId();
  const works: Line = {
    label: t('linkWorks'),
    value: codeSeconds === null ? t('linkOnce') : t('linkOnceFor', { window: windowWords(codeSeconds) }),
  };
  return (
    <section className="app-panel app-gbi__dead" aria-labelledby={title}>
      <div role="alert">
        <StateCard
          icon="unlink"
          titleId={title}
          title={t('deadTitle')}
          line={t('deadBody')}
          detail={<Mono>{t(kind === 'reset' ? 'deadReset' : 'deadRecovery')}</Mono>}
          keys={
            <>
              <Key variant="lime" onClick={onNew}>
                <Icon name="mail" small />
                {t('newLink')}
              </Key>
              <Door href="/help">{t('help')}</Door>
            </>
          }
        />
      </div>
      <Lines lines={[works]} />
      <Rows>
        {(
          [
            ['home', '/home', 'home'],
            ['account', '/uc/account', 'account'],
            ['status', '/status', 'pulse'],
          ] as const
        ).map(([name, href, icon]) => (
          <li key={name}>
            <Row size="one" lead={<Icon name={icon} small />} name={t(name)} href={href} chevron />
          </li>
        ))}
      </Rows>
    </section>
  );
}

export function SupportPart({ headingRef, signInHref }: { headingRef: Ref<HTMLHeadingElement>; signInHref: string }) {
  const { t } = supportRecoveryCopy.useCopy();
  const { api } = useSession();
  const { timeZone } = usePreferences();
  const [email, setEmail] = useState('');
  const [happened, setHappened] = useState('');
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(false);
  const [sent, setSent] = useState<{ email: string; until: string } | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const request = useRef<{ id: string; words: string } | null>(null);
  const mounted = useMounted();

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const address = email.trim();
    const body = happened.trim();
    setRefusal(null);
    if (!validEmail(address) || !body) return setMissing(true);
    setMissing(false);
    setBusy(true);
    const words = JSON.stringify([address.toLowerCase(), body]);
    if (request.current?.words !== words) request.current = { id: `guest:${crypto.randomUUID()}`, words };
    const answer = await api.call(SUPPORT_GUEST_CREATE, {
      email: address,
      category: 'account',
      subject: t('title'),
      body,
      clientRequestId: request.current.id,
    });
    if (!mounted.current) return;
    setBusy(false);
    if (answer.ok) setSent({ email: address, until: answer.data.linkExpiresAt });
    else setRefusal(answer);
  }

  if (sent)
    return (
      <GetBackInCard
        title={t('sentTitle')}
        headingRef={headingRef}
        lede={t('sentBody', { email: maskedEmail(sent.email) })}
        done
        action={
          <Key variant="lime" href={signInHref}>
            {t('toSignIn')}
          </Key>
        }
      >
        <div className="app-box">
          <Lines
            lines={[
              { label: t('request'), value: t('requestValue') },
              { label: t('linkUntil'), value: stamp(sent.until, timeZone) },
            ]}
          />
        </div>
      </GetBackInCard>
    );
  return (
    <GetBackInCard
      id="locked-out"
      title={t('title')}
      headingRef={headingRef}
      lede={t('intro')}
      onSubmit={(event) => void send(event)}
      step={t('answers')}
      action={
        <Key variant="lime" type="submit" aria-disabled={busy || undefined}>
          {busy ? t('sending') : t('send')}
        </Key>
      }
    >
      <Fields>
        <TextField
          label={t('email')}
          type="email"
          autoComplete="email"
          maxLength={320}
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          disabled={busy}
        />
        <TextAreaField
          label={t('happened')}
          maxLength={10_000}
          value={happened}
          onChange={(event) => setHappened(event.target.value)}
          disabled={busy}
        />
      </Fields>
      {missing && <CardRefusal name={t('missing')} />}
      {refusal?.code === 'vendor.email' || refusal?.code === 'support.guest_rate_limited' ? (
        <CardRefusal name={t(refusal.code === 'vendor.email' ? 'off' : 'limited')} sub={<RefusalReference code={refusal.code} />} />
      ) : (
        refusal && <FailureNote result={refusal} />
      )}
      <CardNote icon="people" name={t('second')} sub={t('secondSub')} quiet />
    </GetBackInCard>
  );
}

export function RecoveryLinkPart({
  headingRef,
  onDead,
  token,
}: {
  headingRef: Ref<HTMLHeadingElement>;
  onDead: () => void;
  token: string;
}) {
  const { t } = supportRecoveryCopy.useCopy();
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const mounted = useMounted();

  async function recover() {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const answer = await api.call(IDENTITY_SUPPORT_RECOVERY_REDEEM, { token });
    if (!mounted.current) return;
    setBusy(false);
    if (answer.ok) setDone(true);
    else if (answer.code === 'identity.support_recovery_link_invalid') onDead();
    else setRefusal(answer);
  }

  if (done)
    return (
      <GetBackInCard
        id="recovery-link"
        title={t('doneTitle')}
        headingRef={headingRef}
        lede={t('doneBody')}
        done
        action={
          <Key variant="lime" href="/login">
            {t('signIn')}
          </Key>
        }
      />
    );
  return (
    <GetBackInCard
      id="recovery-link"
      title={t('recoverTitle')}
      headingRef={headingRef}
      lede={t('recoverIntro')}
      action={
        <Key variant="lime" onClick={() => void recover()} aria-disabled={busy || undefined}>
          {busy ? t('recovering') : t('recover')}
        </Key>
      }
    >
      {refusal?.code === 'identity.security_locked' || refusal?.code === 'auth.codes_unwired' ? (
        <CardRefusal
          name={t(refusal.code === 'auth.codes_unwired' ? 'unwired' : 'locked')}
          sub={<RefusalReference code={refusal.code} />}
        />
      ) : (
        refusal && <FailureNote result={refusal} />
      )}
    </GetBackInCard>
  );
}
