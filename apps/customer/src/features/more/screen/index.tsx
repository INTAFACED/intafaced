import './more-hub.css';
import { useSyncExternalStore } from 'react';
import { OverviewTemplate } from '@intafaced/ui/lit/templates';
import { betaAccess, subscribeBetaAccess } from '../../../app/beta-volt';
import type { ScreenProps } from '../../../app/screen-types';
import { moreCopy } from './copy';
import { defaultDeskPair, doorLabel, markMenuSpotNavigation, roomTitle } from '../../../app/navigation';
import { usePreferences } from '../../../shared/preferences';
import { allServices, sectionId, visibleSections, web3TileBlockers, type ServiceGroupId } from './tiles';
import { useRoomStates, type RoomState } from './room-state';

export default function MoreScreen(_props: ScreenProps) {
  return <MoreHub states={useRoomStates()} />;
}

const DEFAULT_SPOT_HREF = `/trade/spot/${defaultDeskPair}`;

export function MoreHub({ states }: { states: Record<string, RoomState> }) {
  useSyncExternalStore(subscribeBetaAccess, betaAccess, betaAccess);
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
                  {tiles.map(({ id, href, icon: Icon, title, line, web3 }) => (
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
                            {web3
                              ? t('Blocked by', {
                                  blockers: web3TileBlockers(web3)
                                    .map((key) => t(key))
                                    .join(' · '),
                                })
                              : line && t(line)}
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
  return state.kind === 'live' ? (
    <span data-testid="more-tile__state" className="lt-hint" data-state={state.state}>
      {t(`Room ${state.state}`)}
    </span>
  ) : (
    <span data-testid="more-tile__state" className="lt-hint" data-state="parked" data-blocker={state.blocker}>
      {t(`Room parked ${state.blocker}`)}
    </span>
  );
}
