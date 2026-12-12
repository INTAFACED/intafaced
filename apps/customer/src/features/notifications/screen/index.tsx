import { Grid } from '@intafaced/ui/app';
import '@intafaced/ui/app/app.css';
import '@intafaced/ui/app/parts.css';
import '@intafaced/ui/app/parts-shared.css';
import '@intafaced/ui/app/parts-account.css';
import type { ScreenProps } from '../../../app/screen-types';
import { LitViews } from './LitViews';
import NotificationsPage from './NotificationsPage';
import { type NotifyView } from './NotifyNav';

const viewOf = (search: string): NotifyView => {
  const view = new URLSearchParams(search).get('view');
  return view === 'settings' || view === 'delivery' || view === 'alerts' ? view : 'inbox';
};

export default function NotificationsScreen({ search }: ScreenProps) {
  const view = viewOf(search);
  if (view !== 'inbox') return <LitViews view={view} />;
  return (
    <div data-testid="if-notify" data-room="notifications" data-system="app" className="app-shell app-scope">
      <Grid>
        <NotificationsPage />
      </Grid>
    </div>
  );
}
