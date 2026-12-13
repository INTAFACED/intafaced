// World: none
import { test, expect } from './journey.mjs';
import { academyPublic } from './academy-staff.mjs';
import { signUp } from './desk.mjs';

// Learn (intafaced issue 14391, the redesign's S24), in the running app: the Academy's public index lists the courses
// svc-academy publishes, each with its first items as cards, and opens one. Nothing is seeded by hand. Learn is reached
// as a person reaches it: since the beta blueprint's fold (issue 15059) Learn is a part of Help, so from a Help
// topic's "Learn the basics" door; /learn opens Help at its Learn part, the address kept.

async function openLearn(page) {
  await page.goto('/help');
  await page
    .getByRole('navigation', { name: 'Browse by topic', exact: true })
    .getByRole('link', { name: /^Getting started/ })
    .click();
  await page.getByTestId('help-learn').click();
  await expect(page).toHaveURL('/learn');
}

test('Learn lists the published courses, and a course card opens its lesson in the reader', async ({ page }) => {
  await signUp(page, 'lrn');
  const cards = await academyPublic('publicCourses');
  expect(cards.length, 'the stack publishes at least one course').toBeGreaterThan(0);
  await openLearn(page);
  await expect(page.getByRole('heading', { level: 1, name: 'How can we help?', exact: true })).toBeVisible();
  await expect(
    page.getByTestId('learn').getByRole('heading', { level: 2, name: 'Learn how markets and money work', exact: true }),
  ).toBeFocused();
  // One section per published course, in the service's order, each with at most three cards.
  await expect(page.locator('[data-learn-course]')).toHaveCount(cards.length);
  const first = cards[0];
  const course = await academyPublic('publicCourse', { slug: first.slug });
  const section = page.locator(`[data-learn-course="${first.slug}"]`);
  const shown = course.syllabus.slice(0, 3);
  await expect(section.locator('[data-learn-card]')).toHaveCount(shown.length);
  for (const item of shown) await expect(section.locator(`[data-learn-card="${item.slug}"]`)).toContainText(item.title);
  // The whole course is one link away.
  await expect(section.getByRole('link', { name: /^See the .+ course$/ })).toHaveAttribute(
    'href',
    `/academy/learning/course/${first.slug}`,
  );
  // Signed in with no enrolment, the enrolled-courses section says there is none.
  const mine = page.locator('[data-learn-mine="true"]');
  await expect(mine.getByRole('heading', { level: 3, name: 'Your courses', exact: true })).toBeVisible();
  await expect(mine.getByText('You are not enrolled in a course. Open a course below to start.', { exact: true })).toBeVisible();

  await section.locator(`[data-learn-card="${shown[0].slug}"]`).click();
  await expect(page).toHaveURL(`/academy/${shown[0].slug}`);
  await expect(page.getByRole('heading', { name: shown[0].title, level: 2, exact: true })).toBeVisible();
});
