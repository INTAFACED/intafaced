import { describe, expect, it, vi } from 'vitest';
import { createStepUpCheck, STEP_UP_NOT_ASKED, type StepUpApprovalConsumer } from './step-up-check.js';

const request = {
  scope: 'trade.step_up.copy.flatten',
  userId: 'user-1',
  sessionId: 'session-1',
  fields: { followId: 'follow-1', requestId: 'request-1' },
  requestId: 'copy.flatten:follow-1:request-1',
} as const;
const refusesAll = () => {
  const consume = vi.fn<StepUpApprovalConsumer['consume']>().mockRejectedValue(new Error('not reached'));
  return { consume, approvals: { consume } };
};

describe('a request without a confirmation (project-state decision PR #5589)', () => {
  it('is refused', async () => {
    const { approvals, consume } = refusesAll();
    const check = createStepUpCheck({ service: 'svc-trade', approvals });
    await expect(check.require({ ...request, approvalId: undefined })).rejects.toMatchObject({ code: 'identity.step_up_required' });
    expect(consume).not.toHaveBeenCalled();
  });

  it('passes on the beta, where a confirmation that was sent is still checked', async () => {
    const { approvals, consume } = refusesAll();
    const check = createStepUpCheck({ service: 'svc-trade', approvals, skip: true });
    await expect(check.require({ ...request, approvalId: ' ' })).resolves.toMatchObject({ stepUpEventId: STEP_UP_NOT_ASKED });
    expect(consume).not.toHaveBeenCalled();
    await expect(check.require({ ...request, approvalId: 'made-up' })).rejects.toMatchObject({ code: 'identity.step_up_unavailable' });
    expect(consume).toHaveBeenCalledOnce();
  });
});
