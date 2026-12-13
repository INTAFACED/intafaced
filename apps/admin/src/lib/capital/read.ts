import 'server-only';
import { type OpsCapitalScenario, type OpsCapitalScenarioInput, type OpsCapitalSnapshot } from '@intafaced/contracts/ops-capital';
import { type FounderCallContext, partFrom, type Part, founderRecordCall } from '@/lib/desk';
import { CAPITAL_REFUSAL_WORDS } from './model';
import { OPS_CAPITAL_SNAPSHOT, OPS_CAPITAL_SCENARIO } from '@intafaced/contracts/ops-capital-procedures';

const labels = (what: string) => ({
  service: 'svc-ops',
  forbiddenMessage: `svc-ops did not accept this founder session for the ${what}. It needs the operator read permission (admin:read).`,
  refusedMessage: (code: string | null) =>
    code !== null && Object.hasOwn(CAPITAL_REFUSAL_WORDS, code) ? CAPITAL_REFUSAL_WORDS[code]! : null,
});

export async function readCapital(ctx: FounderCallContext): Promise<Part<OpsCapitalSnapshot>> {
  const result = await founderRecordCall(ctx, OPS_CAPITAL_SNAPSHOT, undefined);
  return partFrom(result, (d) => d, labels('capital monitor'));
}

export async function readScenario(ctx: FounderCallContext, input: OpsCapitalScenarioInput): Promise<Part<OpsCapitalScenario>> {
  const result = await founderRecordCall(ctx, OPS_CAPITAL_SCENARIO, input);
  return partFrom(result, (d) => d, labels('scenario'));
}
