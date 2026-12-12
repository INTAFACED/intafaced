import {
  BigState,
  Column,
  Figures,
  Icon,
  Key,
  Mono,
  Notice,
  PageHead,
  Panel,
  Row,
  Rows,
  StateCard,
  StatusWord,
  Tag,
  Timeline,
  ToolsPage,
  UptimeRow,
  UptimeRows,
  type UptimeDay,
} from '../src/app/index.js';

const COMPONENTS: readonly { name: string; down: readonly number[] }[] = [
  { name: 'Trading desk', down: [61] },
  { name: 'Order placement', down: [42, 61] },
  { name: 'Market data', down: [] },
  { name: 'Deposits and withdrawals', down: [70] },
];

const daysOf = (down: readonly number[]): UptimeDay[] =>
  Array.from({ length: 90 }, (_, i) => ({
    key: String(i),
    mark: down.includes(i) ? 'down' : i < 6 ? 'none' : 'up',
    title: down.includes(i) ? 'An incident' : i < 6 ? 'No reading' : 'Working',
  }));

export function StatusScreen({ failed = false }: { failed?: boolean }) {
  return (
    <ToolsPage label="Status">
      <PageHead title="Status" words="Whether INTAFACED is working, and what it announced." aside="As of 14:32 WITA · read every 30 s" />
      {failed && (
        <Notice
          icon="refresh"
          name="Couldn't load component status"
          sub='Nothing here should be read as "all working". Last read 14:20 WITA.'
          action={<Key variant="grey">Try again</Key>}
        />
      )}
      <section className="app-balance" aria-label="Platform status">
        <div className="app-balance__label">
          Platform status <Tag test>TEST</Tag>
        </div>
        {failed ? <BigState icon="alert" title="Not read since 14:20" /> : <BigState icon="check" title="Everything is working" />}
        <div className="app-balance__change">
          <span className="app-balance__when">
            {failed ? 'So nothing here says "all working"' : "As of 14:32 WITA · from each component's last reading"}
          </span>
        </div>
      </section>
      <Panel label="Status figures">
        <Figures
          items={[
            { label: 'Open incidents', value: '0' },
            { label: 'Next maintenance', value: 'Sat 02:00' },
            { label: 'Notices', value: '3' },
          ]}
        />
      </Panel>
      <Column span={8}>
        <Panel title="Components" count="Each from its last reading" label="Components">
          {failed ? (
            <Rows>
              <li>
                <Row lead={<Icon name="alert" small />} name="Hidden until it reads again" sub="The page's notice above says why." />
              </li>
            </Rows>
          ) : (
            <UptimeRows label="Components">
              {COMPONENTS.map((c) => (
                <UptimeRow
                  key={c.name}
                  name={c.name}
                  state={<StatusWord tone="done">Working</StatusWord>}
                  days={daysOf(c.down)}
                  label={`Uptime, 90 days: ${c.name}`}
                  from="90 days ago"
                  fromPhone="60 days ago"
                  to="Today"
                />
              ))}
            </UptimeRows>
          )}
        </Panel>
      </Column>
      <Column span={4}>
        <Panel title="Scheduled maintenance" label="Scheduled maintenance">
          <Rows>
            <li>
              <Row
                lead={<Icon name="calendar" small />}
                name="Venue testnet upgrade"
                sub="Sat 14 Dec, 02:00 to 02:30 WITA · TEST"
                trailing={<StatusWord tone="waiting">Scheduled</StatusWord>}
              />
            </li>
          </Rows>
        </Panel>
        <Panel title="Past incidents" count="7 days" label="Past incidents">
          <Rows>
            <li>
              <Row
                size="one"
                lead={<Icon name="pulse" small />}
                name="Slow order updates, TEST"
                trailing={<StatusWord tone="done">Resolved</StatusWord>}
              />
            </li>
          </Rows>
          <Timeline
            items={[
              { key: 'r', word: 'Resolved', when: '9 Dec, 16:41 WITA', body: 'Order updates are on time again.' },
              { key: 'm', word: 'Monitoring', when: '16:22', body: 'The venue fixed its stream. We are watching it.' },
              { key: 'f', word: 'Found', when: '16:00', body: 'Fills reached the desk late. Orders were placed on time.' },
            ]}
          />
        </Panel>
      </Column>
    </ToolsPage>
  );
}

export function NotFoundScreen({ address }: { address: string }) {
  return (
    <ToolsPage label="Not found">
      <Column span="centre">
        <section className="app-panel" aria-labelledby="not-found">
          <StateCard
            icon="compass"
            titleId="not-found"
            title="Not found"
            line="Nothing lives at this address."
            detail={<Mono>{address}</Mono>}
            keys={
              <Key variant="lime" href="#/home">
                <Icon name="home" small />
                Go home
              </Key>
            }
          />
          <Rows>
            <li>
              <Row size="one" lead={<Icon name="search" small />} name="Search for it" href="#/home" chevron />
            </li>
            <li>
              <Row size="one" lead={<Icon name="money" small />} name="Money" href="#/money" chevron />
            </li>
            <li>
              <Row size="one" lead={<Icon name="pulse" small />} name="Status" href="#/status" chevron />
            </li>
          </Rows>
        </section>
      </Column>
    </ToolsPage>
  );
}
