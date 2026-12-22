import { useRef, useState } from 'react';
import type { OwnAgentProposal } from '@intafaced/contracts/agents-own';
import {
  AGENTS_OWN_ASSISTANT_ACCEPT,
  AGENTS_OWN_ASSISTANT_DRAFT,
  AGENTS_OWN_ASSISTANT_STATE,
} from '@intafaced/contracts/agents-own-procedures';
import { navigate } from '../../../app/location';
import type { ApiResult } from '../../../shared/api';
import { useResource } from '../../../shared/resource';
import { useApi } from '../../session';
import { openOnBuilder } from '../agent-room/fresh-draft';
import { carriedWords, carryWords } from './carried';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

export function useAssistantDraft() {
  const api = useApi();
  const state = useResource((signal) => api.call(AGENTS_OWN_ASSISTANT_STATE, undefined, { signal }), 'own-assistant');
  const [description, setDescription] = useState(carriedWords);
  const [proposal, setProposal] = useState<OwnAgentProposal | null>(null);
  const [refused, setRefused] = useState<Failed | null>(null);
  const [busy, setBusy] = useState(false);
  const acceptKey = useRef('');
  const engine = state.resource.status === 'ready' ? state.resource.data.engine : undefined;

  async function draft() {
    setBusy(true);
    setRefused(null);
    setProposal(null);
    const res = await api.call(AGENTS_OWN_ASSISTANT_DRAFT, { description });
    setBusy(false);
    if (!res.ok) return setRefused(res);
    acceptKey.current = `accept:${crypto.randomUUID()}`;
    setProposal(res.data);
  }
  async function accept(shown: OwnAgentProposal) {
    setBusy(true);
    setRefused(null);
    const res = await api.call(AGENTS_OWN_ASSISTANT_ACCEPT, {
      name: shown.name,
      instructions: shown.instructions,
      tools: shown.tools,
      acceptKey: acceptKey.current,
    });
    setBusy(false);
    if (res.ok) {
      carryWords('');
      openOnBuilder(res.data.id);
      navigate(`/agents/${res.data.id}`, true);
    } else setRefused(res);
  }
  return { state, engine, description, setDescription, proposal, setProposal, refused, busy, draft, accept };
}

export type AssistantDraft = ReturnType<typeof useAssistantDraft>;
