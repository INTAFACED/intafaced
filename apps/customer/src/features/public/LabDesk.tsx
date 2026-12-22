import { Key, Pane, Stats, Workspace } from '@intafaced/ui/app';
import { LinkList, Steps } from './desk-parts';
import { labCopy } from './lab-copy';
import { publicDeskCopy } from './public-desk-copy';

export function LabDesk({ detail, off }: { detail: boolean; off: string }) {
  const copy = labCopy.useCopy();
  const d = publicDeskCopy.useCopy().t;
  return (
    <div className="lf-room" data-room="lab">
      <Workspace
        label={copy.t('title')}
        sideLabel={copy.t('elsewhereTitle')}
        side={
          <Pane title={copy.t('elsewhereTitle')}>
            <p className="lf-quiet">{copy.t('elsewhereBody')}</p>
            <LinkList
              links={[
                { href: '/', name: copy.t('home') },
                { href: '/help', name: copy.t('help') },
              ]}
            />
          </Pane>
        }
      >
        <Pane
          level={1}
          title={copy.t('title')}
          sub={copy.t('lead')}
          tools={
            detail ? (
              <Key variant="line" href="/lab">
                {copy.t('back')}
              </Key>
            ) : undefined
          }
        >
          <Stats
            label={copy.t('title')}
            items={[
              { key: 'entries', label: d('labEntries'), value: d('labNone') },
              { key: 'build', label: d('labBuild'), value: d('labOff') },
              { key: 'decides', label: d('labDecides'), value: d('labOwner') },
              { key: 'reference', label: d('labReference'), value: <code lang="zxx">owner.decision</code> },
            ]}
          />
        </Pane>
        <Pane title={d('labEntriesTitle')} count="0" flush>
          <table className="app-table lf-facts lf-wide" aria-label={d('labEntriesTitle')}>
            <thead>
              <tr>
                <th scope="col">{d('colEntry')}</th>
                <th scope="col">{d('colPoints')}</th>
                <th scope="col">{d('colTried')}</th>
                <th scope="col">{d('colSwitch')}</th>
              </tr>
            </thead>
          </table>
          <section role="status" aria-labelledby="lab-state" className="lf-state-row">
            <h3 id="lab-state">{copy.t(detail ? 'detailTitle' : 'noneTitle')}</h3>
            <p>{copy.t(detail ? 'detailBody' : 'noneBody')}</p>
            <p className="lf-quiet">{off}</p>
          </section>
        </Pane>
        <Pane title={d('labSwitchTitle')} count="3" fill>
          <Steps items={[d('labSwitch1'), d('labSwitch2'), d('labSwitch3')]} />
        </Pane>
      </Workspace>
    </div>
  );
}
