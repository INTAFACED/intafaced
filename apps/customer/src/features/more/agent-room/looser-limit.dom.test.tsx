// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnAgent } from '@intafaced/contracts/agents-own';
import { bindCustomerStepUp, type CustomerStepUpBeginInput } from '@intafaced/contracts/customer-step-up';

vi.mock('../../money/StepUpConfirm', () => ({
  StepUpConfirm: ({
    onApproved,
    request,
    words,
  }: {
    onApproved: (id: string) => void;
    request: () => CustomerStepUpBeginInput;
    words: { why: string };
  }) => (
    <>
      <p>{words.why}</p>
      <button type="button" onClick={() => onApproved(approve(request()))}>
        TEST confirm
      </button>
    </>
  ),
}));
import { TestSessionProvider } from '../../session';
const { OwnAgentPage } = await import('./own-agent');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = '11111111-1111-4111-8111-111111111111';
const PERSON = 'u-test';
type Stands = Record<'perSessionCap' | 'perCall' | 'perSession' | 'perPeriod' | 'hardLimit', string | null>;
type Input = Partial<Record<keyof Stands, string | null>> & { stepUpApprovalId?: string };

let stands: Stands;
let down: boolean;
let approvals: string[];
const sent: Array<{ path: string; input: Input }> = [];

/** Identity's side: the door has to take the request, and the approval is bound to its payload. */
function approve(request: CustomerStepUpBeginInput): string {
  const bound = bindCustomerStepUp(PERSON, request);
  if (!bound.ok) throw new Error(bound.code);
  approvals.push(bound.payloadHash);
  return `approval-${approvals.length}`;
}

/** What svc-agents binds this change to. */
function hashOf(input: Input): string {
  const fields: Record<string, string> = { agentId: ID };
  for (const limit of ['perSessionCap', 'perCall', 'perSession', 'perPeriod', 'hardLimit'] as const) {
    fields[`${limit}From`] = limit in input ? (stands[limit] ?? '') : '';
    fields[`${limit}To`] = limit in input ? (input[limit] === null ? 'none' : String(Number(input[limit]))) : '';
  }
  const bound = bindCustomerStepUp(PERSON, { scope: 'agents.step_up.own.limits', purpose: 'own.limits', target: ID, fields });
  if (!bound.ok) throw new Error(bound.code);
  return bound.payloadHash;
}

const agent = (): OwnAgent => ({
  id: ID,
  template: 'TEST',
  name: 'TEST agent',
  instructions: '',
  tools: [],
  perSessionCap: stands.perSessionCap,
  version: 1,
  state: 'draft',
  findings: [],
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
});
const limits = () => ({
  limits: stands.perCall && { perCall: stands.perCall, perSession: stands.perSession, perPeriod: stands.perPeriod, period: 'month' },
  agentCap: stands.perSessionCap,
  effectivePerSession: stands.perSession,
  overageGrace: null,
  assetId: 'USDT',
});
const usage = () => ({
  alertAt: null,
  hardLimit: stands.hardLimit,
  email: false,
  month: '2026-12',
  spent: '0',
  alertCrossed: false,
  alert: null,
  hardLimitReached: false,
  hardLimitRoom: stands.hardLimit,
  assetId: 'USDT',
});

function change(input: Input, limited: ReadonlyArray<keyof Stands>, view: () => unknown) {
  const named = Object.fromEntries(limited.map((limit) => [limit, input[limit]])) as Input;
  const looser = limited.some((limit) => {
    const from = stands[limit];
    if (from === null) return limit.startsWith('per') && limit !== 'perSessionCap' && Number(named[limit]) > 0;
    return named[limit] == null || Number(named[limit]) > Number(from);
  });
  const refuse = (code: string) => ({ ok: false, reason: 'forbidden', message: code, code });
  if (looser) {
    const approval = approvals[Number(input.stepUpApprovalId?.split('-')[1]) - 1];
    if (approval === undefined) return refuse('identity.step_up_required');
    if (down) return refuse('identity.step_up_unavailable');
    if (approval !== hashOf(named)) return refuse('identity.step_up_required');
  }
  stands = { ...stands, ...named } as Stands;
  return { ok: true, data: view() };
}

const api = {
  query: () => undefined,
  mutate: () => undefined,
  call: async (record: { path: string }, input: Input) => {
    if (record.path === 'own.get') return { ok: true, data: agent() };
    if (record.path === 'own.limits.get') return { ok: true, data: limits() };
    if (record.path === 'own.usageLimits.get') return { ok: true, data: usage() };
    const saves: Record<string, () => unknown> = {
      'own.save': () => change(input, ['perSessionCap'], agent),
      'own.limits.set': () => change(input, ['perCall', 'perSession', 'perPeriod'], limits),
      'own.usageLimits.set': () => change(input, ['hardLimit'], usage),
    };
    const save = saves[record.path];
    if (!save) return { ok: false, reason: 'unreachable', message: 'TEST: not answered here' };
    sent.push({ path: record.path, input });
    return save();
  },
};

let root: Root;
let host: HTMLElement;
const settle = () =>
  act(async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  });

async function open(page: 'Build' | 'Limits') {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <TestSessionProvider value={{ userId: PERSON, api }}>
        <OwnAgentPage id={ID} initial={page} />
      </TestSessionProvider>,
    ),
  );
  await settle();
}

const field = (label: string) => {
  const found = [...host.querySelectorAll('label')].find((l) => l.textContent?.includes(label));
  const input =
    found?.querySelector('input') ?? (found?.htmlFor ? host.querySelector<HTMLInputElement>(`#${CSS.escape(found.htmlFor)}`) : null);
  if (!input) throw new Error(`no field ${label}`);
  return input;
};
const button = (label: string) => {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent === label);
  if (!found) throw new Error(`no button ${label}`);
  return found;
};
async function type(label: string, value: string) {
  const input = field(label);
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  await act(async () => input.dispatchEvent(new Event('input', { bubbles: true })));
}
async function press(label: string) {
  await act(async () => button(label).click());
  await settle();
}
const asking = () => host.querySelector('[data-testid="own-agent__looser"]');
const lines = () => [...(asking()?.querySelectorAll('li') ?? [])].map((li) => li.textContent);

beforeEach(() => {
  stands = { perSessionCap: '10', perCall: '1', perSession: '5', perPeriod: '50', hardLimit: '40' };
  down = false;
  approvals = [];
  sent.length = 0;
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

const FORMS = [
  {
    page: 'Build',
    label: 'Spend cap per session',
    save: 'Save draft',
    limit: 'perSessionCap',
    lower: '4',
    higher: '12.50',
    said: 'Draft saved',
  },
  { page: 'Limits', label: 'Per month', save: 'Save limits', limit: 'perPeriod', lower: '20', higher: '75.50', said: 'Limits saved.' },
  {
    page: 'Limits',
    label: 'Hard limit for the month',
    save: 'Save alert and limit',
    limit: 'hardLimit',
    lower: '20',
    higher: '60.50',
    said: 'Alert and limit saved.',
  },
] as const;

describe('a spending limit of an agent a person made', () => {
  it.each(FORMS)('$label: a tighter one is saved at once, a looser one after the person confirms it', async (form) => {
    await open(form.page);
    await type(form.label, form.lower);
    await press(form.save);
    expect(asking()).toBeNull();
    expect(stands[form.limit]).toBe(form.lower);
    expect(host.textContent).toContain(form.said);

    await type(form.label, form.higher);
    await press(form.save);
    const to = form.higher.replace(/0$/, '');
    expect(lines()).toEqual([`${form.label}: from ${form.lower} USDT to ${to} USDT`]);
    expect(stands[form.limit]).toBe(form.lower);
    expect(host.textContent).not.toContain(form.said);
    await press('TEST confirm');
    expect(asking()).toBeNull();
    expect(stands[form.limit]).toBe(form.higher);
    expect(host.textContent).toContain(form.said);
    expect(sent.map(({ input }) => input.stepUpApprovalId)).toEqual([undefined, undefined, 'approval-1']);
  });

  it('the first limits of a new agent are confirmed once, in words of their own', async () => {
    stands = { perSessionCap: '10', perCall: null, perSession: null, perPeriod: null, hardLimit: null };
    await open('Limits');
    await type('Per call', '1');
    await type('Per session', '5.0');
    await type('Per month', '50');
    await press('Save limits');
    expect(lines()).toEqual(['Per call: 1 USDT', 'Per session: 5 USDT', 'Per month: 50 USDT']);
    expect(asking()?.textContent).toContain('With these limits this agent can spend money.');
    expect(stands.perPeriod).toBeNull();
    await press('TEST confirm');
    expect(stands.perPeriod).toBe('50');
    expect(host.textContent).toContain('Limits saved.');
    await type('Hard limit for the month', '40');
    await press('Save alert and limit');
    expect(asking()).toBeNull();
    expect(stands.hardLimit).toBe('40');
    expect(approvals).toHaveLength(1);
  });

  it('taking the hard limit away is confirmed too, and leaving it keeps what was typed', async () => {
    await open('Limits');
    await type('Hard limit for the month', '');
    await press('Save alert and limit');
    expect(lines()).toEqual(['Hard limit for the month: from 40 USDT to not set']);
    await press('Cancel');
    expect(field('Hard limit for the month').value).toBe('');
    expect(sent).toHaveLength(1);
    await press('Save alert and limit');
    await press('TEST confirm');
    expect(stands.hardLimit).toBeNull();
  });

  it('a limit that changed elsewhere is shown again with its new value, and only that confirmation counts', async () => {
    await open('Limits');
    await type('Per month', '60');
    await press('Save limits');
    stands.perPeriod = '30';
    await press('TEST confirm');
    expect(stands.perPeriod).toBe('30');
    expect(asking()?.querySelector('[role="alert"]')?.textContent).toContain('was not accepted for this change');
    expect(lines()).toEqual(['Per month: from 30 USDT to 60 USDT']);
    await press('TEST confirm');
    expect(stands.perPeriod).toBe('60');
  });

  it('a confirmation that could not be checked says so and changes nothing', async () => {
    down = true;
    await open('Build');
    await type('Spend cap per session', '11');
    await press('Save draft');
    await press('TEST confirm');
    expect(asking()?.querySelector('[role="alert"]')?.textContent).toContain('could not be checked just now, so nothing was changed');
    expect(stands.perSessionCap).toBe('10');
  });
});
