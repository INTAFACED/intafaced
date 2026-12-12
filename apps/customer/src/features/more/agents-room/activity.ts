import type { IconName } from '@intafaced/ui/app';
import type { OwnAgentResult } from '@intafaced/contracts/trade-own-agents-procedures';
import { num } from '../../../data/figures';
import { marketName } from '../../../data/market-name';
import type { agentsHomeCopy } from './agents-home-copy';
import { changeTone, shortAddress } from './agent-words';
import { templateIcon, type FleetAgent } from './fleet';

type T = ReturnType<typeof agentsHomeCopy.useCopy>['t'];
export interface ActivityItem {
  readonly id: string;
  readonly at: string;
  readonly icon: IconName;
  readonly name: string;
  readonly more: string | null;
  readonly value: string;
  readonly tone: string;
}

function refusalWhy(t: T, code: string): string {
  if (code === 'agents.allowance_exceeded' || code === 'agents.rebalance_exceeds_allowance') return t('why_allowance');
  if (code === 'agents.agent.paused') return t('why_paused');
  if (code.startsWith('agents.daily_loss')) return t('why_loss');
  if (code.includes('_cap_exceeded')) return t('why_cap');
  if (code.startsWith('agents.policy') || code.startsWith('agents.access') || code.startsWith('agents.agent.')) return t('why_rules');
  if (code.startsWith('trade.venue.')) return t('why_venue');
  return t('why_other');
}

function item(t: T, event: OwnAgentResult['recent'][number], name: string, hidden: boolean): Omit<ActivityItem, 'id' | 'at'> {
  const coin = event.symbol ? marketName(event.symbol).replace(/-[^-]*$/, '') : '';
  const size = event.size ? `${num.coin(event.size)} ${coin}`.trim() : coin;
  const at = event.price ? t('at', { price: num.price(event.price) }) : null;
  switch (event.kind) {
    case 'refused':
      return {
        icon: 'ban',
        name: t('refused', { why: refusalWhy(t, event.code ?? '') }),
        more: event.asked && event.left ? t('asked', { name, asked: num.exactPrice(event.asked), left: num.exactPrice(event.left) }) : name,
        value: t('notSent'),
        tone: 'app-t2',
      };
    case 'stop_set':
      return {
        icon: 'guard',
        name: t('did_stop', { name, market: marketName(event.symbol ?? '') }),
        more: at,
        value: t('armed'),
        tone: '',
      };
    case 'started':
      return { icon: 'arrow', name: t('did_started', { name }), more: null, value: t('state_running'), tone: '' };
    case 'stopped':
      return { icon: 'ban', name: t('did_stopped', { name }), more: null, value: t('state_stopped'), tone: 'app-t2' };
    case 'order': {
      const side = event.side ?? 'buy';
      if (event.state !== 'filled')
        return {
          icon: 'agent',
          name: t(`ask_${side}`, { name, size }),
          more: at,
          value: t(`state_${event.state ?? 'unfilled'}`),
          tone: 'app-t2',
        };
      return {
        icon: 'agent',
        name: t(`did_${side}`, { name, size }),
        more: at,
        value: event.made === null ? t('state_filled') : hidden ? '••••' : num.moneyChange(event.made),
        tone: event.made === null || hidden ? '' : changeTone(event.made),
      };
    }
  }
}

export function activityItems(t: T, agent: FleetAgent, name: string, hidden: boolean): ActivityItem[] {
  const recent = typeof agent.result === 'string' ? [] : agent.result.recent;
  const own = templateIcon(agent.template);
  const on = typeof agent.allowance === 'string' ? null : shortAddress(agent.allowance.subAccount);
  const done = recent.map((event) => {
    const shown = item(t, event, name, hidden);
    const where = event.kind === 'order' ? on : event.kind === 'stop_set' ? t('mainAccount') : null;
    return {
      id: `${agent.id}:${event.id}`,
      at: event.at,
      ...shown,
      more: [shown.more, where].filter(Boolean).join(' · ') || null,
      icon: shown.icon === 'agent' ? own : shown.icon,
    };
  });
  return agent.status === 'paused' && agent.pausedAt
    ? [
        {
          id: `${agent.id}:paused`,
          at: agent.pausedAt,
          icon: 'pause',
          name: t('did_paused', { name }),
          more: null,
          value: t('state_paused'),
          tone: '',
        },
        ...done,
      ]
    : done;
}
