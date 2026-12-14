import { Column, Icon, Skel, ToolsPage } from '@intafaced/ui/app';
import { AppScope } from '../shared/app-system';

export function RoomLoading({ label }: { label: string }) {
  return (
    <AppScope label={label}>
      <ToolsPage label={label}>
        <Column span="centre">
          <section className="app-panel room-loading" role="status" aria-busy="true">
            <div className="app-statecard">
              <span className="app-receipt__mark">
                <Icon name="pulse" />
              </span>
              <p className="app-title">{label}…</p>
              <Skel rows={3} label={label} />
            </div>
          </section>
        </Column>
      </ToolsPage>
    </AppScope>
  );
}
