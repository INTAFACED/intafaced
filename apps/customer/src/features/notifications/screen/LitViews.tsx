import { Pane, Workspace } from '@intafaced/ui/app';
import { RecordListTemplate } from '@intafaced/ui/lit/templates';
import '@intafaced/ui/app/rooms/learn.css';
import { alertsCopy } from './alerts-copy';
import AlertsPage from './AlertsPage';
import { centreCopy } from './centre-copy';
import { notifyCopy } from './copy';
import DeliveryLog from './DeliveryLog';
import NotificationSettings from './NotificationSettings';
import { NotifyTabs } from './NotificationsDesk';
import { NotifyNav, type NotifyView } from './NotifyNav';
import './notify-room.css';

export function LitViews({ view, desk = false }: { view: Exclude<NotifyView, 'inbox'>; desk?: boolean }) {
  const centre = centreCopy.useCopy();
  const alerts = alertsCopy.useCopy();
  const words = notifyCopy.useCopy();
  const title = view === 'settings' ? centre.t('prefsTitle') : view === 'delivery' ? centre.t('deliveryTitle') : alerts.t('title');
  if (desk && view === 'alerts') return <AlertsPage desk />;
  if (desk)
    return (
      <div data-testid="if-notify" data-room="notifications" data-system="app" className="app-shell app-scope ln-room nf-room">
        <Workspace testId={`nf-${view}-ws`} label={title} scroll>
          <Pane level={1} title={title} sub={words.t(view === 'settings' ? 'Preferences lead' : 'Delivery lead')} flush>
            <NotifyTabs current={view} />
            <div className={view === 'settings' ? 'ln-settings' : 'ln-delivery'}>
              {view === 'settings' ? <NotificationSettings /> : <DeliveryLog />}
            </div>
          </Pane>
        </Workspace>
      </div>
    );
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
