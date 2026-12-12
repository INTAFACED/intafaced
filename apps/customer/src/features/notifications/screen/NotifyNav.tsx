import { Tabs } from '@intafaced/ui/lit/templates';
import { alertsCopy } from './alerts-copy';
import { centreCopy } from './centre-copy';

export type NotifyView = 'inbox' | 'alerts' | 'settings' | 'delivery';

const LINKS: readonly { id: NotifyView; href: string; label: 'navInbox' | 'navAlerts' | 'navPreferences' | 'navDelivery' }[] = [
  { id: 'inbox', href: '/notifications', label: 'navInbox' },
  { id: 'alerts', href: '/notifications?view=alerts', label: 'navAlerts' },
  { id: 'settings', href: '/notifications?view=settings', label: 'navPreferences' },
  { id: 'delivery', href: '/notifications?view=delivery', label: 'navDelivery' },
];

function useLinks() {
  const copy = centreCopy.useCopy();
  const alerts = alertsCopy.useCopy();
  return LINKS.map((link) => ({ ...link, text: link.label === 'navAlerts' ? alerts.t('navAlerts') : copy.t(link.label) }));
}

export function NotifyNav({ current }: { current: NotifyView }) {
  const copy = centreCopy.useCopy();
  const links = useLinks();
  return (
    <Tabs
      label={copy.t('navLabel')}
      current={LINKS.find((link) => link.id === current)?.href ?? '/notifications'}
      items={links.map((link) => ({ href: link.href, label: link.text }))}
    />
  );
}

export function AppNotifyNav({ current }: { current: NotifyView }) {
  const copy = centreCopy.useCopy();
  const links = useLinks();
  return (
    <nav className="app-c12" aria-label={copy.t('navLabel')}>
      <div className="app-seg app-seg--inpage">
        {links.map((link) => (
          <a key={link.id} href={link.href} aria-current={link.id === current ? 'page' : undefined}>
            {link.text}
          </a>
        ))}
      </div>
    </nav>
  );
}
