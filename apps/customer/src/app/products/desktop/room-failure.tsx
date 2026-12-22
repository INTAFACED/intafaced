import { Icon, Key, Pane, PaneRow, PaneStack, Workspace } from '@intafaced/ui/app';
import { APP_LINKS } from '../../app-links';
import { appCopy } from '../../app-copy';
import { shellCopy } from '../../shell-copy';
import { DesktopRescue } from './desktop-frame';
import { RoomDirectory } from './room-directory';

export function DesktopRoomFailure({ retry, bare }: { retry: () => void; bare: boolean }) {
  const { t } = appCopy.useCopy();
  const shell = shellCopy.useCopy();
  const room = (
    <Workspace>
      <PaneRow cols="minmax(0, 0.95fr) minmax(0, 2.05fr)" fill>
        <PaneStack>
          <Pane level={1} title={t('This room could not open')} tone="warn" testId="room-failure">
            <div className="wy-state" role="alert">
              <p className="app-head">{t('The interface encountered an error')}</p>
              <p>
                {t(
                  'Try again to open this room. Trying again does not sign you out. An unconfirmed financial request must still be checked before retrying.',
                )}
              </p>
              <div className="wy-keys">
                <Key variant="lime" onClick={retry}>
                  {t('Try again')}
                </Key>
                <Key variant="line" href={APP_LINKS.home}>
                  <Icon name="home" small />
                  {shell.t('Home')}
                </Key>
              </div>
            </div>
          </Pane>
        </PaneStack>
        <RoomDirectory />
      </PaneRow>
    </Workspace>
  );
  return bare ? <DesktopRescue skip={shell.t('Skip to content')}>{room}</DesktopRescue> : room;
}
