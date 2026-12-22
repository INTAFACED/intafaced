import { useId, useState, type ReactNode } from 'react';
import { IDENTITY_AUTH_CONFIRM_EMAIL, IDENTITY_AUTH_REQUEST_EMAIL_CONFIRMATION } from '@intafaced/contracts/identity-auth-procedures';
import { Icon, Key, Pairs, StateCard, type IconName } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-tools.css';
import '@intafaced/ui/app/parts-wayin.css';
import { useMounted } from '../../shared/outside';
import { useLinkToken } from '../../shared/link-token';
import { useSession } from '../session';
import type { ApiResult } from '../../shared/api';
import { FailureNote } from '../../shared/failure-note';
import { RefusalReference } from '../../shared/refusal-reference';
import { confirmEmailCopy } from './confirm-email-copy';
import { CardRefusal, GetBackInFrame } from './GetBackInFrame';
import { DeadLink, WaysOn } from './GetBackInParts';
import { BeforeYouSignIn } from './way-in-desk/WayInDesk';
import { wayInDeskCopy } from './way-in-desk/way-in-desk-copy';

type Refusal = Extract<ApiResult<unknown>, { ok: false }>;

export function ConfirmEmail() {
  const { t } = confirmEmailCopy.useCopy();
  const desk = wayInDeskCopy.useCopy();
  const { api, session } = useSession();
  const token = useLinkToken();
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<'confirmed' | 'sent' | null>(null);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [unsent, setUnsent] = useState<Refusal | null>(null);
  const mounted = useMounted();

  async function confirm() {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    const answer = await api.call(IDENTITY_AUTH_CONFIRM_EMAIL, { token });
    if (!mounted.current) return;
    setBusy(false);
    if (answer.ok) setDone('confirmed');
    else setRefusal(answer);
  }

  async function sendNew() {
    if (busy) return;
    setBusy(true);
    setUnsent(null);
    const answer = await api.call(IDENTITY_AUTH_REQUEST_EMAIL_CONFIRMATION, undefined);
    if (!mounted.current) return;
    setBusy(false);
    if (answer.ok) setDone('sent');
    else setUnsent(answer);
  }

  function unsentWords({ code, retryAfterSeconds: seconds }: Refusal): string | null {
    if (code === 'vendor.email') return t('mailOff');
    if (code === 'auth.email_confirm_unwired') return t('unwired');
    if (code === 'auth.email_confirm_resend_too_soon') return seconds ? t('tooSoon', { seconds }) : t('wait');
    if (code === 'auth.email_confirm_rate_limited') return seconds ? t('tooMany', { minutes: Math.ceil(seconds / 60) }) : t('wait');
    return null;
  }

  const used = refusal?.code === 'auth.email_confirm_used';
  const expired = refusal?.code === 'auth.email_confirm_expired';
  const account = (
    <Key variant="lime" href="/uc/account">
      {t('toAccount')}
    </Key>
  );
  const body = done ? (
    <Card
      icon={done === 'sent' ? 'mail' : 'check'}
      title={t(done === 'sent' ? 'sentTitle' : 'doneTitle')}
      line={t(done === 'sent' ? 'sentBody' : 'doneBody')}
      keys={account}
      done
    />
  ) : used || expired || !token || refusal?.code === 'auth.email_confirm_invalid' ? (
    <DeadLink
      kind="email"
      token={token}
      line={used ? (verified) => t(verified ? 'verifiedBody' : 'usedBody') : expired ? () => t('expiredBody') : undefined}
      keys={(verified) =>
        verified ? (
          account
        ) : (
          <Key
            variant="lime"
            {...(session ? { onClick: () => void sendNew(), 'aria-disabled': busy || undefined } : { href: '/uc/account' })}
          >
            <Icon name="mail" small />
            {t(busy ? 'sending' : 'newLink')}
          </Key>
        )
      }
      note={unsent && <Refused refusal={unsent} words={unsentWords(unsent)} />}
    />
  ) : (
    <Card
      icon="mail"
      title={t('title')}
      line={t('intro')}
      keys={
        <Key variant="lime" onClick={() => void confirm()} aria-disabled={busy || undefined}>
          {t(busy ? 'confirming' : 'confirm')}
        </Key>
      }
    >
      {refusal && <Refused refusal={refusal} words={refusal.code === 'auth.email_confirm_unwired' ? t('unwired') : null} />}
    </Card>
  );
  return (
    <GetBackInFrame
      signInHref="/login"
      task={body}
      desk={{
        title: desk.t('confirmTitle'),
        facts: [
          {
            key: 'link',
            title: desk.t('linkTitle'),
            body: (
              <Pairs
                items={[
                  { key: 'works', label: desk.t('linkWorks'), value: desk.t('linkWorksValue') },
                  { key: 'proves', label: desk.t('linkProves'), value: desk.t('linkProvesValue') },
                ]}
              />
            ),
          },
          { key: 'check', title: desk.t('checkTitle'), body: <BeforeYouSignIn bare /> },
        ],
      }}
    />
  );
}

function Refused({ refusal, words }: { refusal: Refusal; words: string | null }) {
  return words ? <CardRefusal name={words} sub={<RefusalReference code={refusal.code} />} /> : <FailureNote result={refusal} />;
}

function Card({
  icon,
  title,
  line,
  keys,
  done = false,
  children,
}: {
  icon: IconName;
  title: string;
  line: string;
  keys: ReactNode;
  done?: boolean;
  children?: ReactNode;
}) {
  const heading = useId();
  return (
    <section
      className="app-panel app-gbi__dead"
      data-focus-sheet="v2-solid"
      data-obsidian-check={done ? 'true' : undefined}
      aria-labelledby={heading}
    >
      <div role={done ? 'status' : undefined}>
        <StateCard icon={icon} titleId={heading} title={title} line={line} keys={keys} />
      </div>
      {children}
      <WaysOn />
    </section>
  );
}
