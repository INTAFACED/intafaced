// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const world = vi.hoisted(() => ({
  runs: [] as unknown[],
  contractors: [] as unknown[],
  holdRuns: null as Promise<void> | null,
  mutations: [] as { procedure: string; body: unknown }[],
  answer: (_procedure: string, _body: unknown): unknown => null,
}));
vi.mock('../../session', async (original) => {
  const real = await original<typeof import('../../session')>();
  const api = {
    canWrite: () => true,
    query: async (_service: string, procedure: string) => {
      if (procedure === 'businessTeam.overview')
        return {
          ok: true,
          data: {
            account: { id: ACCOUNT, name: 'TEST Payroll', assetId: 'USDT', status: 'active' },
            owner: true,
            me: {
              userId: 'owner',
              handle: 'owner',
              role: 'admin',
              customRole: null,
              advisor: false,
              departmentId: null,
              permissions: ['view', 'export', 'propose', 'approve', 'manage_team', 'team_spend'],
            },
            inviteMinutes: null,
            partner: { label: 'TEST partner bank', amount: '700', asOf: null },
          },
        };
      if (procedure === 'businessPayouts.runs') {
        const hold = world.holdRuns;
        if (hold) await hold;
        return { ok: true, data: world.runs };
      }
      if (procedure === 'businessPayouts.wallet') return { ok: true, data: null };
      if (procedure === 'factorStatus') return { ok: true, data: { authenticator: { on: true }, passkeys: { count: 0 } } };
      if (procedure === 'businessPayouts.contractors') return { ok: true, data: world.contractors };
      return { ok: true, data: [] };
    },
    mutate: async (_service: string, procedure: string, body: unknown) => {
      world.mutations.push({ procedure, body });
      return { ok: true, data: world.answer(procedure, body) };
    },
    call(
      this: { query: (...args: never[]) => unknown; mutate: (...args: never[]) => unknown },
      record: { kind: string; module: string; path: string; output: unknown },
      input?: unknown,
      opts?: unknown,
    ) {
      return Reflect.apply(record.kind === 'query' ? this.query : this.mutate, this, [
        record.module,
        record.path,
        input,
        record.output,
        opts,
      ]);
    },
  };
  const session = { api, userId: 'owner', profiles: { business: { accountId: ACCOUNT, name: 'TEST Payroll' } } };
  return { ...real, useSession: () => session as never };
});

const ACCOUNT = vi.hoisted(() => '44444444-4444-4444-8444-444444444444');

import { BusinessPayoutsRoom } from './BusinessPayoutsRoom';

const run = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  accountId: ACCOUNT,
  assetId: 'USDT',
  fileSha256: 'TEST',
  status: 'draft',
  total: '0',
  lines: [],
  issues: [],
  threshold: null,
  approvalsNeeded: 0,
  confirmedBy: null,
  approvals: [],
  partnerKey: `bank.business.bulk-pay:${id}`,
  partnerMoveId: null,
  partnerPayees: null,
  partnerReason: null,
  partnerReasonText: null,
  createdAt: '2026-11-22T00:00:00.000Z',
  sentAt: null,
  ...over,
});
const EMPTY = '11111111-1111-4111-8111-111111111111';
const fresh = run('22222222-2222-4222-8222-222222222222', {
  total: '500',
  lines: [
    { line: 1, name: 'TEST Ana', iban: 'DE89370400440532013000', amount: '300', reference: 'Dec' },
    { line: 2, name: 'TEST Ben', iban: 'GB82WEST12345698765432', amount: '200', reference: 'Dec' },
  ],
});

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root | null = null;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  world.mutations = [];
  world.holdRuns = null;
  world.contractors = [];
  world.runs = [run(EMPTY, { issues: [{ line: 1, code: 'asset_mismatch', detail: 'EUR', raw: 'TEST Cy' }] })];
  world.answer = (procedure, body) => {
    const id = (body as { runId: string }).runId;
    if (procedure === 'stepUp.begin') return { challengeId: '55555555-5555-4555-8555-555555555555', totp: true, webauthn: null };
    if (procedure === 'stepUp.complete') return { stepUpApprovalId: 'TEST-approval' };
    if (procedure === 'businessPayouts.importRun') return { ...fresh, id };
    if (procedure === 'businessPayouts.payBatch') {
      const b = body as { batchId: string };
      return {
        id: b.batchId,
        accountId: ACCOUNT,
        assetId: 'USDT',
        total: '40',
        status: 'sending',
        approvalsNeeded: 0,
        ruleId: null,
        createdBy: 'owner',
        approvals: [],
        lines: [],
        partnerKey: `bank.business.contractor-batch:${b.batchId}`,
        partnerMoveId: null,
        partnerPayees: null,
        refusalCode: null,
        partnerReasonText: null,
        createdAt: '2026-11-22T00:00:00.000Z',
        sentAt: null,
      };
    }
    if (procedure === 'businessPayouts.confirmRun') return { ...fresh, id, status: 'awaiting_approval', confirmedBy: 'owner' };
    return null;
  };
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host.remove();
  document.body.innerHTML = '';
});
const settle = () =>
  act(async () => {
    for (let turn = 0; turn < 20; turn++) await Promise.resolve();
  });
const typeCode = (code: string) =>
  act(async () => {
    const field = host.querySelector('input[name="step-up-code"]') as HTMLInputElement;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, code);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const button = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(text));

describe('bulk payments: the run just imported', () => {
  it('is the one shown and confirmed while the list of runs is still reloading', async () => {
    root = createRoot(host);
    const mounted = root;
    await act(async () => mounted.render(<BusinessPayoutsRoom />));
    await settle();
    expect(host.querySelector('[data-testid="bulk-run"]')?.getAttribute('data-id')).toBe(EMPTY);

    let release = () => undefined as void;
    world.holdRuns = new Promise<void>((resolve) => (release = resolve));
    const input = host.querySelector('input[type="file"]') as HTMLInputElement;
    const csv = new File(['name,iban,amount,currency,reference\nTEST Ana,DE89370400440532013000,300,USDT,Dec'], 'payroll.csv', {
      type: 'text/csv',
    });
    Object.defineProperty(input, 'files', { value: [csv] });
    await act(async () => void input.dispatchEvent(new Event('change', { bubbles: true })));
    await act(async () => void host.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
    await settle();
    expect(host.textContent).toContain('File imported');
    const imported = world.mutations.find((m) => m.procedure === 'businessPayouts.importRun')!.body as { runId: string };

    const shown = host.querySelector('[data-testid="bulk-run"]');
    expect(shown?.getAttribute('data-id')).toBe(imported.runId);
    expect(host.querySelector('[data-testid="bulk-total"]')?.getAttribute('data-amount')).toBe('500');
    await act(async () => void button('Confirm and send')!.click());
    await settle();
    expect(world.mutations.filter((m) => m.procedure === 'businessPayouts.confirmRun')).toEqual([]);
    await typeCode('123456');
    await act(async () => void host.querySelector<HTMLFormElement>('[data-testid="step-up-confirm"] form')!.requestSubmit());
    await settle();
    expect(world.mutations.find((m) => m.procedure === 'stepUp.begin')?.body).toEqual({
      scope: 'bank.step_up.businessPayouts.confirmRun',
      purpose: 'businessPayouts.confirmRun',
      target: imported.runId,
      fields: { runId: imported.runId },
    });
    expect(world.mutations.filter((m) => m.procedure === 'businessPayouts.confirmRun').map((m) => m.body)).toEqual([
      { runId: imported.runId, stepUpApprovalId: 'TEST-approval' },
    ]);
    release();
    await settle();
  });
});

describe('contractor batch', () => {
  // Catches: Pay selected invoices sending payBatch with no step-up approval, which svc-bank refuses bank.step_up_required wherever step-up is required; the record's stepUpApprovalId is optional, so no type or schema sees it, and only a stack with step-up on did.
  it('pays the picked invoices only after a fresh step-up bound to the batch, and sends its approval', async () => {
    world.contractors = [
      {
        id: '66666666-6666-4666-8666-666666666666',
        accountId: ACCOUNT,
        name: 'TEST Dee',
        email: null,
        ibanLast4: '3000',
        walletAddress: null,
        onboarded: 'business',
        invoices: [
          {
            id: '77777777-7777-4777-8777-777777777777',
            contractorId: '66666666-6666-4666-8666-666666666666',
            number: 'TEST-1',
            amount: '40',
            assetId: 'USDT',
            dueDate: null,
            status: 'open',
            createdAt: '2026-11-22T00:00:00.000Z',
          },
        ],
        createdAt: '2026-11-22T00:00:00.000Z',
      },
    ];
    root = createRoot(host);
    const mounted = root;
    await act(async () => mounted.render(<BusinessPayoutsRoom />));
    await settle();
    await act(
      async () =>
        void host.querySelector('[role="checkbox"], input[type="checkbox"]')!.dispatchEvent(new MouseEvent('click', { bubbles: true })),
    );
    await act(async () => void button('Pay selected invoices')!.click());
    await settle();
    expect(world.mutations.filter((m) => m.procedure === 'businessPayouts.payBatch')).toEqual([]);
    await typeCode('123456');
    await act(async () => void host.querySelector<HTMLFormElement>('[data-testid="step-up-confirm"] form')!.requestSubmit());
    await settle();
    expect(host.textContent).toContain('Batch recorded.');
    const begun = world.mutations.find((m) => m.procedure === 'stepUp.begin')?.body as { fields: { batchId: string } };
    expect(begun).toMatchObject({
      scope: 'bank.step_up.businessPayouts.payBatch',
      purpose: 'businessPayouts.payBatch',
      target: begun.fields.batchId,
      fields: { accountId: ACCOUNT },
    });
    expect(world.mutations.filter((m) => m.procedure === 'businessPayouts.payBatch').map((m) => m.body)).toEqual([
      {
        accountId: ACCOUNT,
        batchId: begun.fields.batchId,
        invoiceIds: ['77777777-7777-4777-8777-777777777777'],
        stepUpApprovalId: 'TEST-approval',
      },
    ]);
  });
});
