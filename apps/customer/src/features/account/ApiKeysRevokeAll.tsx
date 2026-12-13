import { useRef, useState } from 'react';
import type { ApiResult } from '../../shared/api';
import { defineCopy } from '../../shared/i18n';
import { Key, PFoot, PLine, Sheet } from '@intafaced/ui/app';
import { useSession } from '../session';
import { IDENTITY_REVOKE_ALL_API_KEYS } from '@intafaced/contracts/identity-revoke-all-api-keys-procedures';
import { Failure } from './kit-parts';

const copy = defineCopy('api-keys-revoke-all', {
  open: 'Revoke all keys',
  title: 'Revoke all your API keys',
  body: 'Every live key on this account stops working at once, and every program using one is refused. This cannot be undone: make new keys afterwards.',
  confirm: 'Revoke all',
  sending: 'Revoking…',
  cancel: 'Cancel',
  done: 'Every live key is revoked.',
});

export function RevokeAllKeys({ liveKeys, onDone, head = false }: { liveKeys: number; onDone: () => void; head?: boolean }) {
  const { t } = copy.useCopy();
  const { api, userId } = useSession();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Extract<ApiResult<unknown>, { ok: false }> | null>(null);
  const [done, setDone] = useState(false);
  const sending = useRef(false);

  async function revokeAll() {
    if (sending.current || !userId) return;
    sending.current = true;
    setBusy(true);
    setFailure(null);
    try {
      const answer = await api.call(IDENTITY_REVOKE_ALL_API_KEYS, { userId });
      if (answer.ok) {
        setOpen(false);
        setDone(true);
        onDone();
        return;
      }
      setFailure(answer);
      if (answer.reason === 'uncertain') onDone();
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      {done &&
        (head ? (
          <span role="status">{t('done')}</span>
        ) : (
          <PLine>
            <span role="status">{t('done')}</span>
          </PLine>
        ))}
      {liveKeys > 0 &&
        (head ? (
          <Key
            variant="quiet"
            onClick={() => {
              setDone(false);
              setOpen(true);
            }}
          >
            {t('open')}
          </Key>
        ) : (
          <PFoot>
            <Key
              variant="grey"
              onClick={() => {
                setDone(false);
                setOpen(true);
              }}
            >
              {t('open')}
            </Key>
          </PFoot>
        ))}
      {open && (
        <Sheet
          title={t('title')}
          test={false}
          onClose={() => !busy && setOpen(false)}
          foot={
            <>
              <Key variant="lime" aria-disabled={busy || undefined} onClick={() => void revokeAll()}>
                {busy ? t('sending') : t('confirm')}
              </Key>
              <Key variant="grey" aria-disabled={busy || undefined} onClick={() => !busy && setOpen(false)}>
                {t('cancel')}
              </Key>
            </>
          }
        >
          <p>{t('body')}</p>
          {failure && <Failure result={failure} />}
        </Sheet>
      )}
    </>
  );
}
