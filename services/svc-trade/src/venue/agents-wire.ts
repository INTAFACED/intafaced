import type { Sql } from 'postgres';
import type { ServiceAuthMode, ServiceSigner, StepUpCheck } from '@intafaced/contracts';
import { env } from '../env.js';
import { AgentAccounts, parseAgentAccountValues } from './agent-account.js';
import { SqlAgentAccountStore } from './agent-account-store.js';
import { SqlAgentConnectionStore } from './agent-connection-store.js';
import { AgentDesk } from './agent-desk.js';
import { SqlAgentDeskAuditStore } from './agent-desk-store.js';
import { createAgentKeyCallReader, createAgentKeyReader } from './agent-key-read-client.js';
import { AgentActivity, SqlAgentOrderCallStore } from './agent-order-calls.js';
import { AgentOrders } from './agent-orders.js';
import { SqlAllowanceStore } from './own-agent-allowance-store.js';
import { SqlPlanStore } from './own-agent-plan-store.js';
import { OwnAgentRebalance, SqlRebalanceStore } from './own-agent-rebalance.js';
import { createOwnAgentPolicy } from './own-agent-policy-client.js';
import { OwnAgentTrading } from './own-agent-trading.js';
import { createIdentityFreezeRead } from '../quant/live-run/ports.js';
import type { UserVenueDoor } from './user-venue-door.js';

export function wireVenueAgents(deps: {
  sql: Sql;
  userVenue: UserVenueDoor | null;
  stepUp: StepUpCheck;
  outS2s?: { signer: ServiceSigner; mode: ServiceAuthMode };
  agentConnectionStore?: SqlAgentConnectionStore;
}) {
  const { sql, userVenue, stepUp, outS2s } = deps;
  const freeze = createIdentityFreezeRead(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s);
  const agentAccountStore = new SqlAgentAccountStore(sql);
  const agentAccountValues = parseAgentAccountValues(env);
  const agentAccounts = userVenue
    ? new AgentAccounts({
        door: userVenue,
        store: agentAccountStore,
        stepUp,
        values: agentAccountValues,
        freeze,
        now: () => new Date(),
      })
    : null;
  const agentConnectionStore = deps.agentConnectionStore ?? new SqlAgentConnectionStore(sql);
  const agentOrders = userVenue
    ? new AgentOrders({
        door: userVenue,
        accounts: agentAccountStore,
        connections: agentConnectionStore,
        keys: createAgentKeyReader(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
        stepUp,
        values: agentAccountValues,
        freeze,
        now: () => new Date(),
      })
    : null;
  const agentActivity = userVenue
    ? new AgentActivity({
        connections: agentConnectionStore,
        calls: createAgentKeyCallReader(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
        log: new SqlAgentOrderCallStore(sql),
        now: () => new Date(),
      })
    : null;
  const agentDesk = userVenue
    ? new AgentDesk({
        byItself: userVenue.byItself,
        connections: agentConnectionStore,
        accounts: agentAccountStore,
        audit: new SqlAgentDeskAuditStore(sql),
        keys: createAgentKeyReader(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
        calls: createAgentKeyCallReader(env.IDENTITY_URL, env.INTERNAL_SERVICE_SECRET, outS2s),
        venue: () => userVenue.venue(),
        now: () => new Date(),
      })
    : null;
  const ownAgentPlanStore = new SqlPlanStore(sql);
  const ownAgentAllowances = new SqlAllowanceStore(sql);
  const ownAgentTrading = userVenue
    ? new OwnAgentTrading({
        door: userVenue,
        store: ownAgentAllowances,
        events: ownAgentPlanStore,
        policy: env.AGENTS_URL.trim() ? createOwnAgentPolicy(env.AGENTS_URL.trim(), env.INTERNAL_SERVICE_SECRET, outS2s) : null,
        values: agentAccountValues,
        freeze,
        now: () => new Date(),
      })
    : null;
  const ownAgentRebalance = ownAgentTrading
    ? new OwnAgentRebalance({ trading: ownAgentTrading, store: new SqlRebalanceStore(sql), now: () => new Date() })
    : null;
  return {
    agentAccountStore,
    agentAccountValues,
    agentAccounts,
    agentOrders,
    agentActivity,
    agentDesk,
    ownAgentTrading,
    ownAgentRebalance,
    ownAgentPlanStore,
    ownAgentAllowances,
  };
}
