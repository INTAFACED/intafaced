import { Grid } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-account.css';
import type { ScreenProps } from '../../../app/screen-types';
import { notifyCopy } from './copy';
import { LitViews } from './LitViews';
import NotificationsPage from './NotificationsPage';
import { AppNotifyNav, type NotifyView } from './NotifyNav';

const viewOf = (search: string): NotifyView => {
  const view = new URLSearchParams(search).get('view');
  return view === 'settings' || view === 'delivery' || view === 'alerts' ? view : 'inbox';
};

export default function NotificationsScreen({ search }: ScreenProps) {
  const view = viewOf(search);
  const copy = notifyCopy.useCopy();
  if (view !== 'inbox') return <LitViews view={view} />;
  return (
    <div data-testid="if-notify" data-room="notifications" data-system="app" className="app-shell app-scope">
      <Grid>
        <header className="app-c12 app-pagehead">
          <h1 className="app-title">{copy.t('Notifications')}</h1>
          <p className="app-label app-t2">{copy.t('Page words')}</p>
        </header>
        <AppNotifyNav current={view} />
        <NotificationsPage />
      </Grid>
    </div>
  );
}
