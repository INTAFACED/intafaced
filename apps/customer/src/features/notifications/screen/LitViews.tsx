import { RecordListTemplate } from '@intafaced/ui/lit/templates';
import { alertsCopy } from './alerts-copy';
import AlertsPage from './AlertsPage';
import { centreCopy } from './centre-copy';
import DeliveryLog from './DeliveryLog';
import NotificationSettings, { WaysCards } from './NotificationSettings';
import { DeliveryDesk, SettingsDesk } from './NotifyDeskViews';
import { NotifyNav, type NotifyView } from './NotifyNav';
import { TelegramCard } from './TelegramCard';
import { useCentre } from './use-centre';
import './notify-room.css';

function SettingsView() {
  const { load, reload, mute } = useCentre();
  return (
    <SettingsDesk
      status={load.status}
      onRetry={reload}
      ways={load.status === 'ready' ? <WaysCards channels={load.channels} mute={mute} reload={reload} /> : null}
      telegram={<TelegramCard />}
    />
  );
}

export function LitViews({ view, desk = false }: { view: Exclude<NotifyView, 'inbox'>; desk?: boolean }) {
  const centre = centreCopy.useCopy();
  const alerts = alertsCopy.useCopy();
  if (desk && view === 'alerts') return <AlertsPage desk />;
  if (desk && view === 'settings') return <SettingsView />;
  if (desk)
    return (
      <DeliveryDesk>
        <DeliveryLog />
      </DeliveryDesk>
    );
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
