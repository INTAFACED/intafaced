import type { Resource } from '../../shared/resource';
import { useResource } from '../../shared/resource';
import { num } from '../../data/figures';
import { useWallet } from '../protocol';
import { useSession } from '../session';
import { readAgentOpening, type AgentOpening, type AgentTerms } from './agent-connect-api';
import { agentOpeningCopy } from './agent-opening-copy';

type Failure = Extract<Resource<AgentOpening>, { status: 'failed' }>['failure'];

/** `opens`: nothing the venue asks for stands in the way of a new account. Otherwise what to say instead of the form. */
export type OpeningRule =
  | { state: 'opens' }
  | { state: 'noWallet' | 'asking' | 'short' | 'never'; words: string }
  | { state: 'unread'; words: string; failure: Failure; retry: () => void };

/** What the venue wants before it opens an account, for the wallet that is connected here: read before the person types or confirms anything. */
export function useOpeningRule(terms: AgentTerms): OpeningRule {
  const { t } = agentOpeningCopy.useCopy();
  const { api, userId } = useSession();
  const wallet = useWallet();
  const needed = terms.subAccountVolume ?? null;
  const owner = wallet.status === 'connected' && wallet.address ? wallet.address.toLowerCase() : null;
  const asks = needed !== null && owner !== null;
  const { resource, reload } = useResource<AgentOpening>(
    (signal) => (asks ? readAgentOpening(api, owner, signal) : Promise.resolve({ ok: true, data: { volumeRule: null } })),
    `agent-opening:${userId}:${asks ? owner : ''}`,
  );
  if (terms.onlyOwnAccount) return { state: 'never', words: t('never') };
  if (needed === null) return { state: 'opens' };
  const venue = terms.agentPermission?.venue ?? '';
  const say = (amount: string, then: string) => `${t('needed', { venue, needed: num.exact(amount) })} ${then}`;
  if (owner === null && wallet.status !== 'restoring' && wallet.status !== 'connecting')
    return { state: 'noWallet', words: say(needed, t('noWallet')) };
  if (owner === null || resource.status === 'loading') return { state: 'asking', words: say(needed, t('asking', { venue })) };
  if (resource.status === 'failed') return { state: 'unread', words: say(needed, t('unread')), failure: resource.failure, retry: reload };
  const rule = resource.data.volumeRule;
  if (rule === null || rule.met) return { state: 'opens' };
  return { state: 'short', words: say(rule.needed, t('short', { traded: num.exact(rule.traded) })) };
}
