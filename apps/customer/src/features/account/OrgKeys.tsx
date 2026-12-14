import { useRef, useState, type ReactNode } from 'react';
import { DEVELOPER_ROLES, type DeveloperRole, type DeveloperTeam } from '@intafaced/contracts/api-keys';
import { ChooseField, Key, Panel, PFoot, PLine } from '@intafaced/ui/app';
import { useResource } from '../../shared/resource';
import { useSession } from '../session';
import { RevokedReason, RevokeSheet, stateOf, type Sheet } from './ApiKeys';
import { apiKeysCopy as copy, type ApiKeysPlainKey } from './api-keys-copy';
import { changeRefusal, developerRoleRequestId, readDeveloperTeam, readMyOrgs, revokeOrgKey, setDeveloperRole } from './developer-keys-api';
import { Failure, Loading } from './app-parts';

const ROLE_REFUSALS = new Set([
  'identity.developer_roles_unset',
  'identity.developer_role_denied',
  'identity.developer_role_unknown',
  'identity.developer_member_unknown',
  'identity.developer_request_conflict',
]);

function RoleRow({ team, member, onSaved }: { team: DeveloperTeam; member: DeveloperTeam['members'][number]; onSaved: () => void }) {
  const { t } = copy.useCopy();
  const { api } = useSession();
  const [roleValue, setRoleValue] = useState(member.developerRole ?? '');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<ApiKeysPlainKey | null>(null);
  const owner = member.orgRole === 'admin';
  const unset = team.rolesPublished === null;
  async function save() {
    if (busy) return;
    const role = (DEVELOPER_ROLES as readonly string[]).includes(roleValue) ? (roleValue as DeveloperRole) : null;
    setBusy(true);
    setSaid(null);
    try {
      const answer = await setDeveloperRole(
        api,
        team.orgId,
        member.userId,
        role,
        developerRoleRequestId(team.orgId, member.userId, member.roleVersion, role),
      );
      if (answer.ok) {
        onSaved();
      } else if (answer.code && ROLE_REFUSALS.has(answer.code)) {
        setSaid(`roleRefused.${answer.code}` as ApiKeysPlainKey);
      } else {
        setSaid('roleUncertain');
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <tr data-member-id={member.userId}>
      <th scope="row">
        <bdi lang="und">{member.email}</bdi>
      </th>
      <td>
        {owner ? (
          t('roleOwner')
        ) : (
          <form
            className="app-keyrow"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <ChooseField
              label={t('colRole')}
              value={roleValue}
              onChange={setRoleValue}
              disabled={unset || busy}
              options={[
                { value: '', label: t('roleNone') },
                ...(team.rolesPublished ?? []).map((role) => ({ value: role, label: t(`role.${role}`) })),
              ]}
            />
            <Key type="submit" variant="grey" disabled={unset || busy}>
              {t('roleSave')}
            </Key>
            {said && <p role="alert">{t(said)}</p>}
          </form>
        )}
      </td>
    </tr>
  );
}

function OrgArea({ orgId, at }: { orgId: string; at: (iso: string) => ReactNode }) {
  const { t } = copy.useCopy();
  const { api, userId } = useSession();
  const { resource, reload } = useResource((signal) => readDeveloperTeam(api, orgId, signal), `developer-team:${userId}:${orgId}`);
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [notice, setNotice] = useState<ApiKeysPlainKey | null>(null);
  const sending = useRef(false);
  const now = Date.now();
  if (resource.status === 'loading') return <Loading label={t('orgLoading')} />;
  if (resource.status === 'failed') return <Failure result={resource.failure} retry={reload} />;
  const team = resource.data;
  const reasonId = `org-manage-${orgId}`;
  const refusal = team.manageRefusal;
  const roleKey = team.myRole ? (`orgRole.${team.myRole}` as const) : ('orgRole.none' as const);

  async function revoke(reason: string) {
    if (!sheet || sending.current) return;
    sending.current = true;
    const target = sheet.key;
    setSheet({ ...sheet, busy: true, refusal: null, failure: null });
    try {
      const answer = await revokeOrgKey(api, orgId, target.id, reason);
      if (answer.ok) {
        setSheet(null);
        setNotice('orgRevokeDone');
        reload();
        return;
      }
      const named = changeRefusal(answer);
      setSheet({ key: target, busy: false, refusal: named, failure: named ? null : answer });
    } finally {
      sending.current = false;
    }
  }

  return (
    <div data-testid="api-keys__org" data-org-id={orgId}>
      <Panel title={t('orgTitle', { org: team.orgName })} headingId={`org-${orgId}`}>
        <PLine>{t('orgIntro')}</PLine>
        {team.rolesPublished === null && (
          <PLine>
            <span data-testid="api-keys__roles-unset" role="status">
              {t('rolesNotSet')}
            </span>
          </PLine>
        )}
        <PLine>
          <span data-testid="api-keys__my-role">
            {t('orgMyRole')}: {t(roleKey)}
          </span>
        </PLine>
        {refusal && (
          <PLine>
            <span id={reasonId} data-testid="api-keys__manage-reason" role="status">
              {t(`manage.${refusal}`)}
            </span>
          </PLine>
        )}
        <PFoot>
          {refusal ? (
            <Key variant="grey" disabled aria-describedby={reasonId} data-testid="api-keys__org-create">
              {t('orgCreate')}
            </Key>
          ) : (
            <Key variant="lime" href={`/uc/safe/api-keys/new?org=${orgId}`} data-testid="api-keys__org-create">
              {t('orgCreate')}
            </Key>
          )}
        </PFoot>
        {notice && (
          <PLine>
            <span role="status">{t(notice)}</span>
          </PLine>
        )}
        {team.keys.length === 0 ? (
          <PLine>
            <span role="status">{t('orgEmpty')}</span>
          </PLine>
        ) : (
          <div className="app-keys">
            <table data-testid="api-keys__org-table" className="app-table app-keys__table">
              <thead>
                <tr>
                  <th scope="col">{t('colName')}</th>
                  <th scope="col">{t('colPrefix')}</th>
                  <th scope="col">{t('colScopes')}</th>
                  <th scope="col">{t('colCreated')}</th>
                  <th scope="col">{t('colState')}</th>
                  <th scope="col">{t('colActions')}</th>
                </tr>
              </thead>
              <tbody>
                {team.keys.map((key) => {
                  const state = stateOf(key, now);
                  return (
                    <tr key={key.id} data-key-id={key.id}>
                      <th scope="row">
                        <bdi lang="und">{key.name}</bdi>
                      </th>
                      <td>
                        <code lang="und">{key.prefix}</code>
                      </td>
                      <td className="app-keys__wrap">
                        <bdi lang="und">{key.scopes.join(', ')}</bdi>
                      </td>
                      <td>{at(key.createdAt)}</td>
                      <td>{state === 'stateRevoked' ? <RevokedReason apiKey={key} /> : t(state)}</td>
                      <td>
                        {!key.revoked && (
                          <Key
                            variant="quiet"
                            disabled={refusal !== null || sheet !== null}
                            aria-describedby={refusal ? reasonId : undefined}
                            onClick={() => {
                              setNotice(null);
                              setSheet({ key, busy: false, refusal: null, failure: null });
                            }}
                          >
                            {t('revoke')}
                          </Key>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {team.myRole === 'owner' && (
          <>
            <h3 className="app-subhead">{t('teamTitle')}</h3>
            <div className="app-keys">
              <table data-testid="api-keys__team" className="app-table app-keys__table">
                <thead>
                  <tr>
                    <th scope="col">{t('colMember')}</th>
                    <th scope="col">{t('colRole')}</th>
                  </tr>
                </thead>
                <tbody>
                  {team.members.map((member) => (
                    <RoleRow
                      key={member.userId}
                      team={team}
                      member={member}
                      onSaved={() => {
                        setNotice('roleSaved');
                        reload();
                      }}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {sheet && <RevokeSheet sheet={sheet} onClose={() => !sheet.busy && setSheet(null)} onSubmit={(reason) => void revoke(reason)} />}
      </Panel>
    </div>
  );
}

export function OrgKeys({ at }: { at: (iso: string) => ReactNode }) {
  const { api, userId } = useSession();
  const { resource, reload } = useResource((signal) => readMyOrgs(api, signal), `my-orgs:${userId}`);
  if (resource.status === 'loading') return null;
  if (resource.status === 'failed') return <Failure result={resource.failure} retry={reload} />;
  return (
    <>
      {resource.data.orgs.map((org) => (
        <OrgArea key={org.id} orgId={org.id} at={at} />
      ))}
    </>
  );
}
