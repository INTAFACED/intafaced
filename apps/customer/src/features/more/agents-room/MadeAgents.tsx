import { useState, type ReactNode } from 'react';
import { Fail, Key, Panel, PFoot, PLine, StatusWord } from '@intafaced/ui/app';
import { ownAgentDeletedSchema, OWN_AGENT_DELETE_CONFIRMATION, type OwnAgent } from '@intafaced/contracts/agents-own';
import {
  AGENTS_OWN_DELETE,
  AGENTS_OWN_LIST,
  AGENTS_OWN_SESSION_OPEN,
  AGENTS_OWN_SHARED_WITH_ME,
  AGENTS_OWN_STATUS,
} from '@intafaced/contracts/agents-own-procedures';
import { useApi } from '../../session';
import { callAs } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import { agentBuilderCopy } from '../agent-builder-copy';
import { Refusal, refusalCode } from '../agent-room/own-agent';
import { AppFailure, AppRead, PressKey, WordTable, type Failed } from './app-parts';

function Answer({ failed }: { failed: Failed }) {
  const code = refusalCode(failed);
  return code ? <Fail name={<Refusal code={code} inline />} /> : <AppFailure result={failed} />;
}

function MadeAgentOpen({ agent, children }: { agent: OwnAgent; children?: ReactNode }) {
  const api = useApi();
  const { t } = agentBuilderCopy.useCopy();
  const loaded = useResource((signal) => api.call(AGENTS_OWN_STATUS, { id: agent.id }, { signal }), `own-status:${agent.id}`);
  const [opened, setOpened] = useState<string | null>(null);
  const [refused, setRefused] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  const off = loaded.resource.status === 'ready' ? loaded.resource.data.status !== 'active' : null;
  async function open() {
    setBusy(true);
    setRefused(null);
    const res = await api.call(AGENTS_OWN_SESSION_OPEN, { id: agent.id });
    setBusy(false);
    if (!res.ok) return setRefused(res);
    setOpened(res.data.sessionId);
  }
  return (
    <>
      <td>
        <AppRead resource={loaded.resource} retry={loaded.reload} rows={1}>
          {(view) => (
            <StatusWord tone={view.status === 'active' ? 'done' : 'plain'}>
              <span data-testid="agent-status">
                {t(view.status === 'active' ? 'status_active' : view.status === 'paused' ? 'status_paused' : 'status_disabled')}
              </span>
            </StatusWord>
          )}
        </AppRead>
      </td>
      <td>
        <div className="app-agentkeys">
          <PressKey off={off !== false || busy} onPress={() => void open()}>
            {t('openSession')}
          </PressKey>
          {children}
        </div>
        {opened ? (
          <p role="status">
            {t('sessionOpen')}{' '}
            <a href={`/agents/${agent.id}`}>
              <code lang="zxx">{opened}</code>
            </a>
          </p>
        ) : null}
        {refused ? <Answer failed={refused} /> : null}
      </td>
    </>
  );
}

const versionWords = (t: ReturnType<typeof agentBuilderCopy.useCopy>['t'], agent: Pick<OwnAgent, 'state' | 'version'>) =>
  t(agent.state === 'published' ? 'versionPublished' : 'versionDraft', { version: String(agent.version) });

export function MadeAgents() {
  const api = useApi();
  const { t } = agentBuilderCopy.useCopy();
  const [reads, setReads] = useState(0);
  const mine = useResource((signal) => api.call(AGENTS_OWN_LIST, { limit: 50 }, { signal }), `own-agents:${reads}`);
  const [deleting, setDeleting] = useState<OwnAgent | null>(null);
  const [refused, setRefused] = useState<Failed | null>(null);
  const [deleted, setDeleted] = useState(false);
  const [busy, setBusy] = useState(false);
  async function remove(agent: OwnAgent) {
    setBusy(true);
    setRefused(null);
    const res = await callAs(
      api,
      AGENTS_OWN_DELETE,
      { id: agent.id, confirm: OWN_AGENT_DELETE_CONFIRMATION },
      ownAgentDeletedSchema.refine((row) => row.id === agent.id),
    );
    setBusy(false);
    setDeleting(null);
    if (!res.ok) return setRefused(res);
    setDeleted(true);
    setReads((n) => n + 1);
  }
  const count = mine.resource.status === 'ready' && mine.resource.data.length > 0 ? mine.resource.data.length : undefined;
  return (
    <Panel surface="ledger" title={t('madeTitle')} count={count}>
      <AppRead resource={mine.resource} retry={mine.reload} empty={t('madeEmpty')}>
        {(rows) => (
          <WordTable stack label={t('madeTitle')} headers={[t('madeName'), t('madeVersion'), t('madeStatus'), t('madeActions')]}>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <a href={`/agents/${row.id}`}>{row.name || t('untitled')}</a>
                </td>
                <td>{versionWords(t, row)}</td>
                <MadeAgentOpen agent={row}>
                  {row.state === 'draft' && row.version === 1 ? (
                    <PressKey
                      off={busy}
                      onPress={() => {
                        setRefused(null);
                        setDeleted(false);
                        setDeleting(row);
                      }}
                    >
                      {t('deleteDraft')}
                    </PressKey>
                  ) : null}
                </MadeAgentOpen>
              </tr>
            ))}
          </WordTable>
        )}
      </AppRead>
      <PFoot bare>
        <Key variant="grey" href="/agents/new">
          {t('makeFromStarter')}
        </Key>
      </PFoot>
      {deleting ? (
        <div role="alertdialog" aria-label={t('deleteTitle')}>
          <PLine top ruled>
            <b>{t('deleteTitle')}</b> {t('deleteBody', { name: deleting.name || t('untitled') })}
          </PLine>
          <PFoot bare>
            <PressKey off={busy} onPress={() => void remove(deleting)}>
              {t('deleteConfirm')}
            </PressKey>
            <PressKey off={busy} onPress={() => setDeleting(null)}>
              {t('deleteCancel')}
            </PressKey>
          </PFoot>
        </div>
      ) : null}
      {refused ? <Answer failed={refused} /> : null}
      {deleted ? (
        <p className="app-pline" role="status">
          {t('deleted')}
        </p>
      ) : null}
    </Panel>
  );
}

export function SharedAgents() {
  const api = useApi();
  const { t } = agentBuilderCopy.useCopy();
  const shared = useResource((signal) => api.call(AGENTS_OWN_SHARED_WITH_ME, { limit: 50 }, { signal }), 'own-agents-shared');
  return (
    <Panel title={t('sharedTitle')} label={t('sharedTitle')}>
      <AppRead resource={shared.resource} retry={shared.reload} empty={t('sharedEmpty')} rows={1}>
        {(rows) => (
          <WordTable stack label={t('sharedTitle')} headers={[t('madeName'), t('madeVersion'), t('sharedOwner')]}>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>{row.name || t('untitled')}</td>
                <td>{versionWords(t, row)}</td>
                <td>
                  <code lang="zxx">{row.ownerId}</code>
                </td>
              </tr>
            ))}
          </WordTable>
        )}
      </AppRead>
    </Panel>
  );
}
