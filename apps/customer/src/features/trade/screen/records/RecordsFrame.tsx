import type { ReactNode } from 'react';
import { Key, PaneEmpty, PaneTabs, Skel, Workspace } from '@intafaced/ui/app';
import '@intafaced/ui/app/rooms/records.css';
import { savePreferences } from '../../../../shared/preferences';
import { recordsCopy } from './records-copy';
import { PracticeMark } from '../../../../shared/PracticeMark';

export type RecordsRoom = 'orders' | 'positions' | 'journal' | 'account' | 'rules' | 'downloads';

const FAMILY: readonly { id: RecordsRoom; href: string }[] = [
  { id: 'orders', href: '/trade/orders' },
  { id: 'positions', href: '/trade/positions' },
  { id: 'journal', href: '/trade/journal' },
  { id: 'account', href: '/trade/account' },
  { id: 'rules', href: '/trade/risk/rules' },
  { id: 'downloads', href: '/trade/markets/downloads' },
];

export function RecordsFrame({
  room,
  title,
  sub,
  tools,
  side,
  children,
}: {
  room: RecordsRoom;
  title?: string;
  sub?: ReactNode;
  tools?: ReactNode;
  side?: ReactNode;
  children: ReactNode;
}) {
  const { t } = recordsCopy.useCopy();
  return (
    <Workspace side={side} sideLabel={t('side')} testId="records-room">
      <header className="rec-bar" data-room={room}>
        <h1 className="app-title">
          {title ?? t(room)}
          {room === 'rules' || room === 'downloads' ? null : <PracticeMark />}
        </h1>
        {sub !== undefined && <span className="rec-bar-sub">{sub}</span>}
        <PaneTabs label={t('family')} value={room} tabs={FAMILY.map((f) => ({ id: f.id, label: t(f.id), href: f.href }))} />
        {tools !== undefined && <div className="ws-tools">{tools}</div>}
      </header>
      {children}
    </Workspace>
  );
}

export function RecordsOpening({ room, retrying = false }: { room: RecordsRoom; retrying?: boolean }) {
  const { t } = recordsCopy.useCopy();
  return (
    <RecordsFrame room={room}>
      {retrying && (
        <p className="rec-note" role="status" data-venue-reconnecting>
          {t('reconnecting')}
        </p>
      )}
      <div className="rec-wait" role="status" aria-busy="true">
        <Skel rows={8} label={t('opening')} />
      </div>
    </RecordsFrame>
  );
}

export function RecordsSignedOut({ room }: { room: RecordsRoom }) {
  const { t } = recordsCopy.useCopy();
  const here = typeof location === 'undefined' ? '/trade/orders' : location.pathname + location.search;
  return (
    <RecordsFrame room={room}>
      <section className="rec-state" aria-labelledby="rec-signed-out">
        <h2 className="app-head" id="rec-signed-out">
          {t(`signedOut_${room}`)}
        </h2>
        <PaneEmpty
          action={
            <span className="rec-keys">
              <Key variant="lime" href={`/login?redirect=${encodeURIComponent(here)}`}>
                {t('signIn')}
              </Key>
              <Key variant="line" href="/trade">
                {t('markets')}
              </Key>
            </span>
          }
        >
          {t('signedOutBody')}
        </PaneEmpty>
      </section>
    </RecordsFrame>
  );
}

export function RecordsHidden({ room }: { room: RecordsRoom }) {
  const { t } = recordsCopy.useCopy();
  return (
    <RecordsFrame room={room}>
      <section className="rec-state" aria-labelledby="rec-hidden">
        <h2 className="app-head" id="rec-hidden">
          {t('hiddenTitle')}
        </h2>
        <PaneEmpty
          action={
            <Key variant="lime" onClick={() => savePreferences({ hideBalances: false })}>
              {t('showBalances')}
            </Key>
          }
        >
          {t('hiddenBody')}
        </PaneEmpty>
      </section>
    </RecordsFrame>
  );
}

export function RecordsDown({ room }: { room: RecordsRoom }) {
  const { t } = recordsCopy.useCopy();
  return (
    <RecordsFrame room={room}>
      <section className="rec-state" aria-labelledby="rec-down">
        <h2 className="app-head" id="rec-down">
          {t('venueOffTitle')}
        </h2>
        <p role="alert">{t('venueOffBody')}</p>
      </section>
    </RecordsFrame>
  );
}
