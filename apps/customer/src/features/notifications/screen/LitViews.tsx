import { RecordListTemplate } from '@intafaced/ui/lit/templates';
import { alertsCopy } from './alerts-copy';
import AlertsPage from './AlertsPage';
import { centreCopy } from './centre-copy';
import DeliveryLog from './DeliveryLog';
import NotificationSettings from './NotificationSettings';
import { NotifyNav, type NotifyView } from './NotifyNav';
import './notify-room.css';

export function LitViews({ view }: { view: Exclude<NotifyView, 'inbox'> }) {
  const centre = centreCopy.useCopy();
  const alerts = alertsCopy.useCopy();
  const title = view === 'settings' ? centre.t('prefsTitle') : view === 'delivery' ? centre.t('deliveryTitle') : alerts.t('title');
  return (
    <div data-testid="if-notify" className="nf-room">
      <RecordListTemplate
        title={title}
        state={{ kind: 'ready' }}
        filters={<NotifyNav current={view} />}
        list={view === 'settings' ? <NotificationSettings /> : view === 'delivery' ? <DeliveryLog /> : <AlertsPage />}
      />
    </div>
  );
}
