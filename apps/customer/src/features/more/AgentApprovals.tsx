import { useRef, useState } from 'react';
import { useApi } from '../session';
import { useResource, type Resource } from '../../shared/resource';
import type { Failed } from './AgentGuardrails';
import { agentApprovalsCopy } from './agent-approvals-copy';
import { type OwnAgentInboxRow } from '@intafaced/contracts/agents-own';
import {
  AGENTS_OWN_INBOX,
  AGENTS_OWN_APPROVAL_APPROVE,
  AGENTS_OWN_APPROVAL_REJECT,
  AGENTS_OWN_APPROVAL_EDIT,
} from '@intafaced/contracts/agents-own-procedures';

export const SHOWN = 100;

export type Done = { readonly words: string; readonly result?: unknown };

export function useApprovalsInbox() {
  const api = useApi();
  const { t } = agentApprovalsCopy.useCopy();
  const inbox = useResource((signal) => api.call(AGENTS_OWN_INBOX, { limit: SHOWN + 1 }, { signal }), 'own-inbox');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Done | null>(null);
  const [refused, setRefused] = useState<Failed | null>(null);
  const [editing, setEditing] = useState<OwnAgentInboxRow | null>(null);
  const lastRead = useRef<Extract<Resource<OwnAgentInboxRow[]>, { status: 'ready' }> | null>(null);
  if (inbox.resource.status === 'ready') lastRead.current = inbox.resource;
  else if (inbox.resource.status === 'failed') lastRead.current = null;
  const rereading = inbox.resource.status === 'loading' && lastRead.current !== null;
  const shown = rereading ? lastRead.current! : inbox.resource;
  const locked = busy || rereading;

  async function decide<T>(run: () => Promise<{ ok: true; data: T } | Failed>, words: (data: T) => Done) {
    setBusy(true);
    setDone(null);
    setRefused(null);
    const res = await run();
    setBusy(false);
    inbox.reload();
    if (!res.ok) return setRefused(res);
    setDone(words(res.data));
    setEditing(null);
  }
  const approve = (row: OwnAgentInboxRow) =>
    decide(
      () => api.call(AGENTS_OWN_APPROVAL_APPROVE, { requestId: row.id }),
      (data) => ({ words: t(data.repeated ? 'approvedAgain' : 'approved'), result: data.request.result }),
    );
  const reject = (row: OwnAgentInboxRow) =>
    decide(
      () => api.call(AGENTS_OWN_APPROVAL_REJECT, { requestId: row.id }),
      () => ({ words: t('rejected') }),
    );
  const edit = (row: OwnAgentInboxRow, input: Record<string, string>) =>
    decide(
      () => api.call(AGENTS_OWN_APPROVAL_EDIT, { requestId: row.id, input }),
      () => ({ words: t('edited') }),
    );

  return { inbox, shown, locked, done, refused, editing, setEditing, approve, reject, edit };
}
