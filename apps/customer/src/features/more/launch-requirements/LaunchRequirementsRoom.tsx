// volt-room: /launch/requirements
import { Tag, Text } from '@intafaced/ui/lit';
import { ReadingTemplate, Tabs } from '@intafaced/ui/lit/templates';
import { launchCopy } from '../launch-copy';
import { launchDepthCopy } from '../launch-depth-copy';
import { launchCatalogueCopy } from '../launch-catalogue-copy';
import { moreRoomRoutesCopy } from '../more-room-routes-copy';
import { preservePaperHref } from '../trade-context';

const SECTIONS = [
  { href: '/launch', key: 'catalogue' },
  { href: '/launch/new', key: 'tabJourney' },
  { href: '/launch/check', key: 'tabCheck' },
  { href: '/launch/requirements', key: 'tabRequirements' },
  { href: '/launch/mine', key: 'tabParticipation' },
] as const;

export function LaunchRequirementsRoom({ paper }: { paper: boolean }) {
  const { t } = launchCopy.useCopy();
  const depth = launchDepthCopy.useCopy();
  const catalogue = launchCatalogueCopy.useCopy();
  const routes = moreRoomRoutesCopy.useCopy();
  return (
    <div data-room="launch-requirements">
      <ReadingTemplate
        title={routes.t('launchRequirements')}
        description={t('scope')}
        state={{ kind: 'ready' }}
        section={
          <Tabs
            label={depth.t('sections')}
            current={preservePaperHref('/launch/requirements', paper)}
            items={SECTIONS.map((s) => ({
              href: preservePaperHref(s.href, paper),
              label: s.key === 'catalogue' ? catalogue.t('tabCatalogue') : depth.t(s.key),
            }))}
          />
        }
        body={<LaunchRequirements />}
      />
    </div>
  );
}

export function LaunchRequirements({ orders = false }: { orders?: boolean }) {
  const { Copy, t, languageFor, directionFor } = launchCopy.useCopy();
  return (
    <div lang={languageFor('launchUnavailable')} dir={directionFor('launchUnavailable')}>
      <Tabs
        label={t('nav')}
        current=""
        items={[
          { label: t('overview'), href: '/launch' },
          { label: t('participation'), href: '/uc/innovation/myorders' },
        ]}
      />
      <section>
        <Text as="h2" variant="heading">
          <Copy k={orders ? 'ordersUnavailable' : 'launchUnavailable'} />
        </Text>
        <p>
          <Copy k={orders ? 'ordersBody' : 'launchBody'} />
        </p>
        <a className="lt-button lt-button-primary" href="/support">
          <Copy k="support" />
        </a>
        <section>
          <Text as="h3" variant="label">
            <Copy k="required" />
          </Text>
          <dl className="lt-kv">
            {(['issuance', 'listing', 'sale'] as const).map((key) => (
              <div key={key}>
                <dt>
                  <Copy k={key} />{' '}
                  <Tag tone="neutral">
                    <Copy k="unavailable" />
                  </Tag>
                </dt>
                <dd>
                  <Copy k={key === 'issuance' ? 'issuanceBody' : key === 'listing' ? 'listingBody' : 'saleBody'} />
                </dd>
              </div>
            ))}
          </dl>
          <Text as="h4" variant="label">
            <Copy k="details" />
          </Text>
          <p>
            <Copy k="detailsBody" />
          </p>
        </section>
      </section>
      <aside>
        <section>
          <Text as="h3" variant="label">
            <Copy k={orders ? 'returnTitle' : 'history'} />
          </Text>
          <p>
            <Copy k={orders ? 'returnBody' : 'historyBody'} />
          </p>
          <a className="lt-link lt-link-alone" href={orders ? '/launch' : '/uc/innovation/myorders'}>
            <Copy k={orders ? 'returnLink' : 'historyLink'} />
          </a>
        </section>
        <section>
          <Text as="h3" variant="label">
            <Copy k="market" />
          </Text>
          <p>
            <Copy k="marketBody" />
          </p>
          <a className="lt-link lt-link-alone" href="/market/mine">
            <Copy k="marketLink" />
          </a>
        </section>
      </aside>
    </div>
  );
}
