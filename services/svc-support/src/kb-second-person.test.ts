import { expect, it } from 'vitest';
import { KbAuthoring } from './kb-authoring.js';
import { MemoryKbReviewBook } from './kb-review.js';
import { MemorySupportStore } from './store.js';

const AUTHOR = '33333333-3333-4333-8333-333333333333';
const REVIEWER = '44444444-4444-4444-8444-444444444444';

// Catches: an author approving their own help article, or publishing it unapproved; the comparison is plain code, and the desk's other tests always approve with a second person.
it('a help article reaches customers only after someone other than its author approves it', async () => {
  const store = new MemorySupportStore();
  const desk = new KbAuthoring(store, new MemoryKbReviewBook());
  const { id, revision } = await desk.saveDraft(AUTHOR, {
    id: 'withdraw-time',
    title: 'How long a withdrawal takes',
    body: 'A withdrawal is sent once it is approved.',
    language: 'en',
    sectionId: 'withdrawals',
    baseRevision: 0,
  });
  await desk.submit(AUTHOR, { id, revision });

  await expect(desk.approve(AUTHOR, { id, revision })).rejects.toMatchObject({ code: 'support.kb_same_operator' });
  await expect(desk.publish(AUTHOR, { id, revision })).rejects.toMatchObject({ code: 'support.kb_not_approved' });
  expect(await store.getPublishedKb(id)).toBeNull();

  await desk.approve(REVIEWER, { id, revision });
  await expect(desk.publish(AUTHOR, { id, revision })).resolves.toMatchObject({ id });
  expect(await store.getPublishedKb(id)).not.toBeNull();
});
