import type { OwnAgent } from '@intafaced/contracts/agents-own';
import { agentBuilderCopy } from '../agent-builder-copy';
import { agentsHomeCopy } from './agents-home-copy';
import { TRADING_TEMPLATES } from './fleet';

export function useAgentNames(): (agent: Pick<OwnAgent, 'name' | 'template'>) => string {
  const { t } = agentsHomeCopy.useCopy();
  const builder = agentBuilderCopy.useCopy();
  return (agent) => {
    if (agent.name) return agent.name;
    const trading = TRADING_TEMPLATES[agent.template];
    if (trading) return t(`name_${trading.kind}`);
    return agent.template === 'service-starter' ? t('templateStarter') : builder.t('untitled');
  };
}

export const shortAddress = (address: string) => (address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address);

export const changeTone = (value: string) => (/[1-9]/.test(value) ? (value.startsWith('-') ? 'app-down' : 'app-gain') : '');
