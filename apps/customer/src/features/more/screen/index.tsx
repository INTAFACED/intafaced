import './more-hub.css';
import { OverviewTemplate } from '@intafaced/ui/lit/templates';
import type { ScreenProps } from '../../../app/screen-types';
import { moreCopy } from './copy';
import { defaultDeskPair, doorLabel, markMenuSpotNavigation, roomTitle } from '../../../app/navigation';
import { usePreferences } from '../../../shared/preferences';
import { useProduct } from '../../../shared/product';
import { allServices, sectionId, visibleSections, type ServiceGroupId } from './tiles';
import { ROOM_STATES, type RoomState } from './room-state';
import { MoreDesk } from './MoreDesk';

export default function MoreScreen(_props: ScreenProps) {
  return useProduct() === 'desktop' ? <MoreDesk states={ROOM_STATES} /> : <MoreHub states={ROOM_STATES} />;
}

const DEFAULT_SPOT_HREF = `/trade/spot/${defaultDeskPair}`;

function MoreHub({ states }: { states: Record<string, RoomState> }) {
  const { t } = moreCopy.useCopy();
  const { language } = usePreferences();
  const groupLabel = (id: ServiceGroupId) => (id === 'Account' || id === 'Web3' || id === 'Information' ? t(id) : doorLabel(id, language));
  return (
    <OverviewTemplate
      title={t('More')}
      state={{ kind: 'ready' }}
      hero={null}
      sections={
        <div className="more-hub">
          <div className="more-hub-columns">
            {visibleSections().map(({ section, tiles }) => (
              <section key={section} className="more-panel" aria-labelledby={sectionId(section)}>
                <h2 data-testid="more-h2" className="more-panel-title" id={sectionId(section)}>
                  {t(section)}
                </h2>
                <ul className="lt-rows more-tiles">
                  {tiles.map(({ id, href, icon: Icon, title, line }) => (
                    <li key={id}>
                      <a
                        data-testid="more-tile"
                        className="lt-row-link more-tile"
                        href={href}
                        data-tile={id}
                        onClick={href === DEFAULT_SPOT_HREF ? () => markMenuSpotNavigation() : undefined}
                      >
                        <span data-testid="more-tile__icon" className="more-tile-icon" aria-hidden="true">
                          <Icon size={18} strokeWidth={1.75} />
                        </span>
                        <span className="lt-lines">
                          <span data-testid="more-tile__title">{t(title)}</span>
                          <span data-testid="more-tile__line" className="lt-hint">
                            {line && t(line)}
                          </span>
                          {states[id] && <RoomStateLine state={states[id]} />}
                        </span>
                      </a>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
          <section className="more-panel more-index" aria-labelledby="more-all-services">
            <div className="more-panel-head">
              <h2 data-testid="more-h2" className="more-panel-title" id="more-all-services">
                {t('All services')}
              </h2>
              <p className="lt-hint">{t('Every page in the app, by area')}</p>
            </div>
            <div className="more-index-groups">
              {allServices().map(({ id, rooms }) => (
                <section key={id} className="more-index-group" aria-labelledby={`more-index-${id}`}>
                  <h3 id={`more-index-${id}`}>{groupLabel(id)}</h3>
                  <ul className="more-index-links">
                    {rooms.map((room) => (
                      <li key={room.path}>
                        <a className="lt-link" href={room.path} data-service={room.path}>
                          {roomTitle(room, language)}
                        </a>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>
          </section>
        </div>
      }
    />
  );
}

function RoomStateLine({ state }: { state: RoomState }) {
  const { t } = moreCopy.useCopy();
  return (
    <span data-testid="more-tile__state" className="lt-hint" data-state="parked" data-blocker={state.blocker}>
      {t(`Room parked ${state.blocker}`)}
    </span>
  );
}
