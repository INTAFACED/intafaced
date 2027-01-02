import type { AssistantJob } from '@intafaced/contracts/identity-assistant-procedures';
export function guidance(job: AssistantJob) {
  const resume = { resume: 'status', jobId: job.id, repeatTest: false } as const;
  const owner = job.stopped
    ? job.stopped.exposure?.state === 'closed'
      ? 'The runner stopped. At the exchange check this run had no positions or pending orders.'
      : job.stopped.exposure?.state === 'closing'
        ? 'The runner stopped. Closing was still in progress.'
        : 'The runner stopped. Remaining positions and orders could not be confirmed.'
    : job.ownerSawStart
      ? 'The owner app reported starting this version. Current exposure is unknown.'
      : job.reviewedTest
        ? 'Owner review began. The outcome is unknown.'
        : job.receipt
          ? 'The owner shared a final payment receipt.'
          : 'Only drafts are visible.';
  const authority = 'You cannot spend. Never infer whether the owner signed or spent from your own access.';
  if (job.results?.length || !job.proposals.some((p) => p.tool === 'test')) return { owner, authority };
  const progress =
    job.testProgress === 'waiting_for_lab'
      ? 'Test still running or waiting for Lab. Ask status again.'
      : job.testProgress === 'awaiting_share'
        ? 'The app received a test ID. Ask status again after the owner shares the figures.'
        : job.testProgress === 'needs_owner'
          ? 'Ask the owner to check Lab. Do not start a second test.'
          : 'Test requested. Ask status again after owner review.';
  return { ...resume, owner, authority, progress, retryAfterSeconds: 10 };
}
