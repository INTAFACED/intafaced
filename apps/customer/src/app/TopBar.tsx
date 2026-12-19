import { Suspense, useId, useRef, useState } from 'react';
import { Button } from '@intafaced/ui/lit';
import { IDENTITY_ME } from '@intafaced/contracts/identity-handles';
import { handleNamed } from '../data/identity';
import { useSession } from '../features/session/session';
import { useResource } from '../shared/resource';
import type { BarParts } from '../shared/bar-slots';
import { useEventListener } from '../shared/outside';
import { ShellIcon } from './icons';
import { shellCopy } from './shell-copy';
import { AccountMenuBody } from './AccountMenu';
import { lazyRoom } from '../shared/lazy-room';

export const preloadMerchantChrome = () => import('../features/pay/portal/chrome/Chrome').then((m) => ({ default: m.MerchantTopBar }));
const MerchantTopBar = lazyRoom(preloadMerchantChrome);

export function usePopup() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEventListener<PointerEvent>(open ? document : null, 'pointerdown', (event) => {
    if (event.target instanceof Node && !ref.current?.contains(event.target)) setOpen(false);
  });
  return { open, setOpen, ref };
}

function Initials() {
  const { api, userId } = useSession();
  const { resource } = useResource((signal) => api.call(IDENTITY_ME, undefined, { signal, accept: handleNamed }), `bar-me:${userId}`);
  const handle = resource.status === 'ready' ? resource.data.handle : null;
  return handle ? <span aria-hidden="true">{handle.slice(0, 2).toUpperCase()}</span> : <ShellIcon name="user" size={18} />;
}

export function AccountButton({ avatar = false, parts = 'tb', onSignOut }: { avatar?: boolean; parts?: BarParts; onSignOut: () => void }) {
  const { t } = shellCopy.useCopy();
  const { open, setOpen, ref } = usePopup();
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  return (
    <div
      className={`${parts}-account`}
      ref={ref}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          setOpen(false);
          button.current?.focus();
        }
      }}
      onBlur={(event) => {
        if (!(event.relatedTarget instanceof Node && ref.current?.contains(event.relatedTarget))) setOpen(false);
      }}
    >
      <Button
        tone="bare"
        ref={button}
        className={!avatar ? `${parts}-icon-button` : parts === 'ds' ? 'ds-avatar' : 'app-avatar'}
        aria-label={t('Account menu')}
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {avatar ? <Initials /> : <ShellIcon name="user" size={18} />}
      </Button>
      {open && (
        <div className={`${parts}-popover ${parts}-account-menu`} id={id}>
          <AccountMenuBody parts={parts} close={() => setOpen(false)} onSignOut={onSignOut} />
        </div>
      )}
    </div>
  );
}

export function MerchantBar({ path, onSignOut }: { path: string; onSignOut: () => void }) {
  return (
    <Suspense fallback={null}>
      <MerchantTopBar path={path} account={<AccountButton onSignOut={onSignOut} />} />
    </Suspense>
  );
}
