import { useId } from 'react';
import { Column, Icon, Key, Mono, Row, Rows, StateCard, ToolsPage } from '@intafaced/ui/app';
import { AppScope } from '../shared/app-system';
import { notFoundCopy } from './not-found-copy';
import { APP_LINKS } from './app-links';
import { DESK_PATH } from './way-in';
import { openTopSearch as openAppSearch } from './TopSearch';
import { openTopSearch as openBoxSearch } from '../proto/box/TopSearch';
import { TRIAL } from '../proto/box/trial';

const openTopSearch = TRIAL ? openBoxSearch : openAppSearch;

const isMac = typeof navigator !== 'undefined' && /mac|iphone|ipad/i.test(navigator.platform);

export default function NotFound({ path }: { path: string }) {
  const { t } = notFoundCopy.useCopy();
  const titleId = useId();
  return (
    <AppScope>
      <ToolsPage label={t('Not found')}>
        <Column span="centre">
          <section className="app-panel" aria-labelledby={titleId} data-testid="not-found">
            <StateCard
              icon="compass"
              titleId={titleId}
              title={t('Not found')}
              line={t('Nothing lives at this address.')}
              detail={<Mono>{path}</Mono>}
              keys={
                <Key variant="lime" href={APP_LINKS.home}>
                  <Icon name="home" small />
                  {t('Go home')}
                </Key>
              }
            />
            <Rows label={t('Ways on')}>
              <li>
                <Row
                  size="one"
                  lead={<Icon name="search" small />}
                  name={t('Search for it')}
                  onPress={openTopSearch}
                  trailing={<span className="app-label app-t3 app-only-laptop">{isMac ? '⌘K' : 'Ctrl K'}</span>}
                  chevron
                />
              </li>
              <li>
                <Row size="one" lead={<Icon name="agent" small />} name={t('Agents')} href="/agents" chevron />
              </li>
              <li>
                <Row size="one" lead={<Icon name="money" small />} name={t('Money')} href={APP_LINKS.money} chevron />
              </li>
              <li>
                <Row size="one" lead={<Icon name="desk" small />} name={t('Trade on the desk')} href={DESK_PATH} chevron />
              </li>
            </Rows>
          </section>
        </Column>
      </ToolsPage>
    </AppScope>
  );
}
