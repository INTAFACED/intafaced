// World: none
import { test, expect } from './journey.mjs';
import { signUp } from './desk.mjs';
import { EDGE, ORIGIN } from './stack.mjs';

// Learn (intafaced issue 14391, the redesign's S24), in the running app: the Academy's public index lists the courses
// svc-academy publishes, each with its first items as cards, and opens one. Nothing is seeded by hand.

/** What a signed-out door answers, read straight from Edge as the page would. */
async function door(procedure, input) {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await fetch(`${EDGE}/api/academy/trpc/${procedure}${query}`, { headers: { origin: ORIGIN } });
  const body = await res.json();
  expect(res.status, JSON.stringify(body).slice(0, 300)).toBe(200);
  return body.result.data;
}

test('Learn lists the published courses signed out, and a course card opens its lesson in the reader', async ({ page }) => {
  const cards = await door('publicCourses');
  expect(cards.length, 'the stack publishes at least one course').toBeGreaterThan(0);
  await page.goto('/learn');
  await expect(page.getByRole('heading', { level: 1, name: 'Learn how markets and money work' })).toBeVisible();
  // One section per published course, in the service's order, each with at most three cards.
  await expect(page.locator('[data-learn-course]')).toHaveCount(cards.length);
  const first = cards[0];
  const course = await door('publicCourse', { slug: first.slug });
  const section = page.locator(`[data-learn-course="${first.slug}"]`);
  const shown = course.syllabus.slice(0, 3);
  await expect(section.locator('[data-learn-card]')).toHaveCount(shown.length);
  for (const item of shown) await expect(section.locator(`[data-learn-card="${item.slug}"]`)).toContainText(item.title);
  // The whole course is one link away.
  await expect(section.getByRole('link', { name: /^See the .+ course$/ })).toHaveAttribute(
    'href',
    `/academy/learning/course/${first.slug}`,
  );
  // A signed-out visitor sees no enrolled-courses section.
  await expect(page.locator('[data-learn-mine]')).toHaveCount(0);

  await section.locator(`[data-learn-card="${shown[0].slug}"]`).click();
  await expect(page).toHaveURL(`/academy/${shown[0].slug}`);
  await expect(page.getByRole('heading', { name: shown[0].title, level: 2 })).toBeVisible();
});

test('Learn signed in puts the enrolled courses first, and says when there are none', async ({ page }) => {
  await signUp(page, 'lrn');
  await page.goto('/learn');
  const mine = page.locator('[data-learn-mine="true"]');
  await expect(mine.getByRole('heading', { level: 2, name: 'Your courses' })).toBeVisible();
  await expect(mine.getByText('You are not enrolled in a course. Open a course below to start.')).toBeVisible();
  await expect(page.locator('[data-learn-course]').first()).toBeVisible();
});
