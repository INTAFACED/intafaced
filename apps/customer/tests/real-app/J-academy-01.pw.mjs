// World: restart
import { test, expect } from './journey.mjs';
import { founderDoor } from './founder-door.mjs';
import { EDGE, ORIGIN, restartWith } from './stack.mjs';

/** Staff act through Academy's admin door with the stack's TEST founder A, the same door the ops desk uses (as J-academy-08). */
const staffDoor = founderDoor();
async function staff(kind, procedure, input) {
  const { ctx, token } = await staffDoor();
  const res = await ctx.edge[kind]('academy', procedure, input, token);
  return { status: res.status, body: JSON.parse(res.text) };
}
const RUN = Date.now().toString(36);

// J-academy-01, in the running app (docs/roadmap/journeys.json): look around the Academy and open a lesson before I
// have an account. Tests titled "J-academy-01 #<n>" prove a whole step. Every step runs signed out, in a fresh browser
// context, against what the service publishes; nothing is seeded by hand.
const J = 'J-academy-01';
const TABS = [
  ['Learning', 'learning'],
  ['Certificates', 'certificates'],
  ['Rooms', 'rooms'],
  ['Videos', 'videos'],
  ['Programmes', 'programmes'],
];

/** What a signed-out door answers, read straight from Edge as the page would. */
async function door(procedure, input) {
  const query = input === undefined ? '' : `?input=${encodeURIComponent(JSON.stringify(input))}`;
  const res = await fetch(`${EDGE}/api/academy/trpc/${procedure}${query}`, { headers: { origin: ORIGIN } });
  const body = await res.json();
  expect(res.status, JSON.stringify(body).slice(0, 300)).toBe(200);
  return body.result.data;
}
const published = (input) => door('publicCurriculum', input);

/** The panel under a level-2 heading: the section the heading titles. */
const panelOf = (scope, title) => scope.getByRole('heading', { name: title, level: 2, exact: true }).locator('xpath=ancestor::section[1]');
const tabStrip = (page) => page.getByRole('group', { name: /academy sections/i }).getByRole('button');
const pressed = (page, name) => tabStrip(page).filter({ hasText: name });

/** The hub's featured slot set by staff through Academy's admin door: a curriculum item by its slug, or nothing (null). */
async function setFeatured(itemSlug, reason) {
  const set = await staff('mutate', 'admin.setFeatured', { itemSlug, reason });
  expect(set.status, JSON.stringify(set.body).slice(0, 300)).toBe(200);
}

test(`${J} #1 /academy is a hub with exactly the five tabs; the featured slot shows only what staff chose, else says nothing is featured yet`, async ({
  page,
  stepPicture,
}) => {
  // The slot as staff left it, put back at the end whatever this step does to it.
  const before = await staff('query', 'admin.featuredSlot');
  expect(before.status, JSON.stringify(before.body).slice(0, 300)).toBe(200);
  const was = before.body.result.data;
  try {
    // Staff choose an article: the hub's slot shows that one, and only it.
    let chosen = null;
    for (const row of await published({ limit: 50 })) {
      // An article the signed-out reader refuses (a release window) is not one a visitor can open; the next is tried.
      const res = await fetch(
        `${EDGE}/api/academy/trpc/publicCurriculumItem?input=${encodeURIComponent(JSON.stringify({ slug: row.slug }))}`,
        {
          headers: { origin: ORIGIN },
        },
      );
      if (res.status === 200) {
        chosen = row;
        break;
      }
    }
    expect(chosen, 'a published article a visitor can open').not.toBeNull();
    await setFeatured(chosen.slug, `TEST ${J}: feature ${chosen.slug}`);
    const hubDoor = await door('publicHub');
    expect(hubDoor.featured?.slug).toBe(chosen.slug);
    expect(hubDoor.lesson).toBeNull();
    await page.goto('/academy');
    // Exactly five tabs, in order, each one shown: none sixth, none hidden.
    await expect(tabStrip(page)).toHaveText(TABS.map(([name]) => name));
    for (const [name] of TABS) await expect(pressed(page, name)).toBeVisible();
    const hub = page.locator('[data-academy-hub="true"]');
    const slot = panelOf(hub, 'Featured');
    await expect(slot.locator('article')).toHaveCount(1);
    await expect(slot.getByRole('link')).toHaveText([chosen.title]);
    await expect(slot.getByRole('link')).toHaveAttribute('href', `/academy/${encodeURIComponent(chosen.slug)}`);
    await expect(slot.getByText('Nothing is featured yet.', { exact: true })).toHaveCount(0);

    // Staff clear the slot: the hub says nothing is featured yet, and shows no sample article in its place.
    await setFeatured(null, `TEST ${J}: nothing featured`);
    expect(await door('publicHub')).toEqual({ featured: null, lesson: null });
    await page.goto('/academy');
    await expect(tabStrip(page)).toHaveText(TABS.map(([name]) => name));
    await expect(slot.getByText('Nothing is featured yet.', { exact: true })).toBeVisible();
    await expect(slot.locator('article')).toHaveCount(0);
    await expect(slot.getByRole('link')).toHaveCount(0);
    await expect(hub.locator('article')).toHaveCount(0);
    await stepPicture();
  } finally {
    // What staff had chosen before this step, back in the slot: a course lesson by its item, else the curriculum item or nothing.
    const reason = was.reason ?? `TEST ${J}: put back`;
    const back =
      was.lesson && !was.curriculum
        ? await staff('mutate', 'admin.featureLesson', { itemId: was.lesson.itemId, reason })
        : await staff('mutate', 'admin.setFeatured', { itemSlug: was.curriculum?.slug ?? null, reason });
    expect(back.status, JSON.stringify(back.body).slice(0, 300)).toBe(200);
  }
});

test(`${J} #2 the news block says it needs a news data feed and is switched off, with the allowlist code`, async ({ page }) => {
  await page.goto('/academy');
  const notice = page.locator('[data-academy-hub="true"] [data-not-connected="feed.news"]');
  await expect(notice).toHaveText('The Academy news block needs a news data feed. It is switched off in this build. feed.news');
  await expect(page.locator('[data-academy-hub="true"]').getByRole('heading', { name: 'News', exact: true })).toBeVisible();
  // No invented headline: the news block holds the notice and nothing else, no item, link or article.
  const news = panelOf(page.locator('[data-academy-hub="true"]'), 'News');
  await expect(news).toHaveText(/^News\s*The Academy news block needs a news data feed\. It is switched off in this build\. feed\.news$/);
  await expect(news.getByRole('listitem')).toHaveCount(0);
  await expect(news.getByRole('link')).toHaveCount(0);
  await expect(news.locator('article')).toHaveCount(0);
});

test(`${J} #3 each tab is its own address, Back returns to the previous tab, an old ?section= link lands on its tab`, async ({ page }) => {
  await page.goto('/academy');
  await expect(page.locator('[data-academy-visitor="true"]')).toBeVisible();
  await expect(tabStrip(page)).toHaveText(TABS.map(([name]) => name));
  for (const [name, slug] of [...TABS.slice(1), TABS[0]]) {
    await pressed(page, name).click();
    await expect(page).toHaveURL(`/academy/${slug}`);
    await expect(pressed(page, name)).toHaveAttribute('aria-pressed', 'true');
  }
  await page.goBack();
  await expect(page).toHaveURL('/academy/programmes');
  await expect(pressed(page, 'Programmes')).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/academy?section=videos');
  await expect(page).toHaveURL('/academy/videos');
  await expect(pressed(page, 'Videos')).toHaveAttribute('aria-pressed', 'true');
});

test(`${J} #4 signed out, Learning shows the published catalogue with no progress; typing part of a title keeps only matching cards, in the chosen sort`, async ({
  page,
}) => {
  const all = await published({ limit: 50 });
  expect(all.length).toBeGreaterThan(1);
  // Learning, opened as a visitor does: from the Academy hub's tab strip.
  await page.goto('/academy');
  await pressed(page, 'Learning').click();
  await expect(page).toHaveURL('/academy/learning');
  const cards = page.getByRole('list', { name: 'Published courses', exact: true }).getByRole('listitem');
  await expect(cards).toHaveCount(all.length);
  await expect(cards.first().getByRole('link')).toHaveText(all[0].title);
  await expect(page.getByRole('progressbar')).toHaveCount(0);

  // Part of a published title that some cards hold and others don't, so typing it narrows the catalogue.
  const holds = (row, word) => `${row.title} ${row.summary}`.toLowerCase().includes(word);
  const part = all
    .flatMap((row) => row.title.toLowerCase().split(/[^a-z]+/))
    .filter((word) => word.length > 3)
    .find((word) => all.filter((row) => holds(row, word)).length > 1 && all.some((row) => !holds(row, word)));
  expect(part, 'a title word some published cards hold and others do not').toBeTruthy();
  const matching = await published({ q: part, sort: 'name_asc', limit: 50 });
  expect(matching.length).toBeGreaterThan(1);
  expect(matching.length).toBeLessThan(all.length);
  await page.getByLabel('Search courses', { exact: true }).fill(part);
  await page.getByLabel('Sort', { exact: true }).selectOption({ label: 'Name, A to Z' });
  await expect(cards).toHaveCount(matching.length);
  await expect(cards.getByRole('link')).toHaveText(matching.map((row) => row.title));
  // Only matching cards remain, and in the chosen sort: titles A to Z as the screen shows them, not as the service says.
  const shown = await cards.getByRole('link').allTextContents();
  expect(shown).toEqual([...shown].sort((a, b) => a.localeCompare(b, 'en')));
  for (const row of matching) expect(holds(row, part)).toBe(true);

  await page.getByLabel('Search courses', { exact: true }).fill('zz no such course zz');
  await expect(page.getByText('No course matches “zz no such course zz”.')).toBeVisible();
});

/** The how-to steps in a lesson body, as the reader numbers them: every numbered list, its entries in order, in words. */
function howToSteps(body) {
  const plain = (text) =>
    text
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
  return body
    .split(/\n\s*\n/)
    .map((block) => block.split('\n'))
    .filter((lines) => /^\d+\. /.test(lines[0] ?? ''))
    .map((lines) => {
      const steps = [];
      for (const line of lines) {
        if (/^(?:\d+\.|[-*]) /.test(line)) steps.push(line.replace(/^(?:\d+\.|[-*]) /, ''));
        else steps[steps.length - 1] += ` ${line}`;
      }
      return steps.map(plain);
    });
}

test(`${J} #6 a lesson opens in the reader by its address, with its how-to steps, its dates only when it has them, and related items only when there are some; a tab name opens the tab, never a lesson`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  // A published lesson with how-to steps, as the service hands it to a signed-out reader: the first whose body numbers them.
  let lesson = null;
  for (const row of await published({ limit: 50 })) {
    // A lesson the signed-out reader refuses is not one this visitor can open; the next is tried.
    const res = await fetch(
      `${EDGE}/api/academy/trpc/publicCurriculumItem?input=${encodeURIComponent(JSON.stringify({ slug: row.slug }))}`,
      {
        headers: { origin: ORIGIN },
      },
    );
    if (res.status !== 200) continue;
    const item = (await res.json()).result.data;
    if (howToSteps(item.body).length > 0) {
      lesson = item;
      break;
    }
  }
  expect(lesson, 'a published lesson whose body numbers how-to steps').not.toBeNull();
  const lists = howToSteps(lesson.body);
  await page.goto(`/academy/${lesson.slug}`);
  await expect(page).toHaveURL(`/academy/${lesson.slug}`);
  const reader = page.locator('article[data-testid="more-body"]');
  await expect(page.getByRole('heading', { name: lesson.title, level: 2 })).toBeVisible();
  await expect(pressed(page, 'Learning')).toHaveAttribute('aria-pressed', 'true');
  // The how-to steps: each numbered list of the lesson, in the reader as a numbered list, step by step, in order.
  await expect(reader.locator('ol')).toHaveCount(lists.length);
  for (const [i, steps] of lists.entries()) await expect(reader.locator('ol').nth(i).getByRole('listitem')).toHaveText(steps);
  // Dates only if they exist: a shipped lesson carries no published or updated date, so none is shown.
  expect(Object.keys(lesson).filter((key) => /date|At$/i.test(key))).toEqual([]);
  await expect(reader.locator('time')).toHaveCount(0);
  await expect(page.locator('[data-academy-visitor="true"] time')).toHaveCount(0);
  // Related items are the ones the service names for this lesson, each a link to its own address.
  const named = await door('publicCurriculumRelated', { slug: lesson.slug, limit: 5 });
  // Every shipped lesson shares its path with others (svc-academy spine.rs related), so the service names some for this one.
  expect(named.length).toBeGreaterThan(0);
  const related = panelOf(page, 'Related');
  await expect(related.getByRole('link')).toHaveText(named.map((row) => row.title));
  for (const [i, row] of named.entries())
    await expect(related.getByRole('link').nth(i)).toHaveAttribute('href', `/academy/${encodeURIComponent(row.slug)}`);
  await expect(page.getByRole('link', { name: 'Sign in' }).first()).toBeVisible();

  // A lesson staff wrote, gave an address and published, in a course of its own: it has dates, and nothing beside it.
  const course = await staffCourse({
    slug: `test-ja1-reader-${RUN}`,
    title: `TEST J-academy-01 reader course ${RUN}`,
    pricing: 'free',
    publish: false,
  });
  const written = ['TEST Size the position before you open it', 'TEST Set the stop where the idea is wrong', 'TEST Write both down'];
  const markdown = (steps) => `TEST How ${J} sizes a trade.\n\n${steps.map((step, i) => `${i + 1}. ${step}`).join('\n')}`;
  const ok = (res) => {
    expect(res.status, JSON.stringify(res.body).slice(0, 300)).toBe(200);
    return res.body.result.data;
  };
  ok(
    await staff('mutate', 'admin.saveLesson', {
      itemId: course.itemId,
      revision: 0,
      blocks: [{ type: 'text', markdown: markdown(written.slice(0, 2)) }],
    }),
  );
  // A tab's name is never a lesson's address: staff are refused by name.
  const reserved = await staff('mutate', 'admin.setLessonAddress', {
    itemId: course.itemId,
    courseRevision: course.revision,
    address: 'videos',
    reason: `TEST ${J}: a tab's name`,
  });
  expect(reserved.status, JSON.stringify(reserved.body).slice(0, 300)).not.toBe(200);
  expect(reserved.body?.error?.data?.cause?.code).toBe('academy.slug_reserved');
  const address = `test-ja1-lesson-${RUN}`;
  let revision = ok(
    await staff('mutate', 'admin.setLessonAddress', {
      itemId: course.itemId,
      courseRevision: course.revision,
      address,
      reason: `TEST ${J}: open the lesson to visitors`,
    }),
  ).courseRevision;
  revision = ok(
    await staff('mutate', 'admin.publishLesson', {
      itemId: course.itemId,
      lessonRevision: 1,
      courseRevision: revision,
      reason: `TEST ${J}: publish the lesson`,
    }),
  ).courseRevision;
  revision = ok(
    await staff('mutate', 'admin.setCourseState', {
      courseId: course.id,
      to: 'published',
      revision,
      reason: `TEST ${J}: publish ${course.slug}`,
    }),
  ).revision;
  const first = await door('publicLesson', { slug: address });
  expect(first.publishedAt).toEqual(expect.any(String));
  expect(first.updatedAt).toBeNull();
  expect(first.related).toEqual([]);
  await page.goto(`/academy/${address}`);
  await expect(page).toHaveURL(`/academy/${address}`);
  const staffTitle = `TEST First lesson of ${course.title}`;
  await expect(page.getByRole('heading', { name: staffTitle, level: 2 })).toBeVisible();
  await expect(reader.locator('ol').getByRole('listitem')).toHaveText(written.slice(0, 2));
  const dates = page.getByTestId('academy-lesson-dates').locator('time');
  await expect(dates).toHaveCount(1);
  await expect(dates).toHaveAttribute('datetime', first.publishedAt);
  await expect(dates).toHaveText(/^Published \S/);
  // No related lesson: no Related block at all, and no filler.
  await expect(page.getByRole('heading', { name: 'Related', exact: true })).toHaveCount(0);
  await expect(page.locator('[data-region="related"]')).toHaveCount(0);

  // Staff publish a change: the lesson keeps the date it was first published and shows the update beside it.
  ok(
    await staff('mutate', 'admin.saveLesson', {
      itemId: course.itemId,
      revision: 1,
      blocks: [{ type: 'text', markdown: markdown(written) }],
    }),
  );
  ok(
    await staff('mutate', 'admin.publishLesson', {
      itemId: course.itemId,
      lessonRevision: 2,
      courseRevision: revision,
      reason: `TEST ${J}: publish the change`,
    }),
  );
  const changed = await door('publicLesson', { slug: address });
  expect(changed.publishedAt).toBe(first.publishedAt);
  expect(changed.updatedAt).toEqual(expect.any(String));
  expect(Date.parse(changed.updatedAt)).toBeGreaterThan(Date.parse(changed.publishedAt));
  await page.reload();
  await expect(reader.locator('ol').getByRole('listitem')).toHaveText(written);
  await expect(dates).toHaveCount(2);
  await expect(dates.nth(0)).toHaveAttribute('datetime', first.publishedAt);
  await expect(dates.nth(1)).toHaveAttribute('datetime', changed.updatedAt);
  await expect(dates.nth(1)).toHaveText(/^Updated \S/);
  await expect(page.locator('[data-region="related"]')).toHaveCount(0);
  await stepPicture();

  for (const [name, slug] of TABS) {
    await page.goto(`/academy/${slug}`);
    await expect(page).toHaveURL(`/academy/${slug}`);
    await expect(pressed(page, name)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('article[data-testid="more-body"]')).toHaveCount(0);
  }
});

/**
 * Academy restarted with its video storage off (blank settings) or back on the stack's TEST video store. The stack
 * serves video by default (J-academy-03 #4 plays one), so this step sets up its own "not configured" first.
 */
const academyVideoStorage = (on) => restartWith('academy', 'LOCAL_STACK_ACADEMY_VIDEO_STORAGE', on);

test(`${J} #7 Videos keeps its full layout and says video storage is not configured`, async ({ page }) => {
  // Two Academy restarts (storage off, then back) can take most of a minute each.
  test.setTimeout(300_000);
  academyVideoStorage(false);
  try {
    await page.goto('/academy/videos');
    await expect(page.getByRole('heading', { name: 'Video library', level: 2 })).toBeVisible();
    await expect(page.getByText('Video storage is not configured, so recordings cannot be listed or played.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Playback', level: 2 })).toBeVisible();
    await expect(page.getByText('This can’t be done right now')).toHaveCount(0);
    // No dead control: no Play button without a video, and every control left either changes tab or signs in.
    const library = panelOf(page, 'Video library');
    const playback = panelOf(page, 'Playback');
    await expect(library.getByRole('button')).toHaveCount(0);
    await expect(playback.getByRole('button')).toHaveCount(0);
    // The panel has drawn (its buttons were counted above); each link it holds opens an Academy tab or signs in.
    for (const href of await library.getByRole('link').evaluateAll((links) => links.map((a) => a.getAttribute('href'))))
      expect(href).toMatch(/^\/(academy(\/|$)|login)/);
    const signIn = playback.getByRole('link', { name: 'Sign in' });
    await expect(signIn).toHaveAttribute('href', /^\/login/);
  } finally {
    academyVideoStorage(true);
  }
});

/** A course staff make: details (a TEST price if given), a one-lesson outline, and the state asked for, through the admin door. */
async function staffCourse({ slug, title, pricing, price = null, priceAsset = null, publish }) {
  const created = await staff('mutate', 'admin.createCourse', {
    slug,
    title,
    summary: `TEST ${title}, made by staff for ${J}.`,
    thumbnailUrl: null,
    pricing,
    price,
    priceAsset,
  });
  expect(created.status, JSON.stringify(created.body).slice(0, 300)).toBe(200);
  const course = created.body.result.data;
  const outline = await staff('mutate', 'admin.saveOutline', {
    courseId: course.id,
    revision: course.revision,
    sections: [{ title: 'TEST Week one', items: [{ kind: 'lesson', title: `TEST First lesson of ${title}`, indent: 0, url: null }] }],
  });
  expect(outline.status, JSON.stringify(outline.body).slice(0, 300)).toBe(200);
  const revision = outline.body.result.data.course.revision;
  const itemId = outline.body.result.data.outline[0].items[0].id;
  if (!publish) return { slug, title, id: course.id, revision, itemId };
  const published = await staff('mutate', 'admin.setCourseState', {
    courseId: course.id,
    to: 'published',
    revision,
    reason: `TEST ${J}: publish ${slug}`,
  });
  expect(published.status, `publishing ${pricing} course ${slug}: ${JSON.stringify(published.body).slice(0, 300)}`).toBe(200);
  return { slug, title, id: course.id, revision: published.body.result.data.revision, itemId };
}

test(`${J} #5 a course card opens the public course page: summary, outcomes, syllabus, instructor and Enrol; a draft or unknown course is the same not-found; a paid course with no price shows without a price`, async ({
  page,
  stepPicture,
}) => {
  test.setTimeout(240_000);
  const cards = await door('publicCourses');
  expect(cards.length).toBeGreaterThan(0);
  const course = await door('publicCourse', { slug: cards[0].slug });
  await page.goto('/academy/learning');
  const courseCards = page.getByRole('list', { name: 'Courses', exact: true }).getByRole('listitem');
  await expect(courseCards).toHaveCount(cards.length);
  await courseCards.first().getByRole('link').click();
  await expect(page).toHaveURL(`/academy/learning/course/${cards[0].slug}`);
  const pageRoot = page.locator(`[data-academy-course="${cards[0].slug}"]`);
  await expect(pageRoot.getByRole('heading', { name: 'About this course' })).toBeVisible();
  // A path course carries no written summary or instructor (svc-academy links.rs public_course): the page says so.
  expect(course.summary).toBeNull();
  expect(course.instructor).toBeNull();
  await expect(pageRoot.getByText('No summary is written for this course.')).toBeVisible();
  const outcomes = pageRoot.getByRole('region', { name: 'What you will learn' }).getByRole('listitem');
  await expect(outcomes).toHaveText(course.outcomes);
  const syllabus = pageRoot.getByRole('region', { name: 'Syllabus' }).getByRole('listitem');
  await expect(syllabus).toHaveCount(course.syllabus.length);
  for (const [i, row] of course.syllabus.entries()) await expect(syllabus.nth(i).getByRole('link')).toHaveText(row.title);
  await expect(pageRoot.getByRole('heading', { name: 'Instructor' })).toBeVisible();
  await expect(pageRoot.getByText('No instructor is named for this course.')).toBeVisible();
  await expect(pageRoot.getByRole('link', { name: 'Sign in to enrol' })).toHaveAttribute(
    'href',
    `/login?redirect=${encodeURIComponent(`/academy/learning/course/${cards[0].slug}`)}`,
  );
  // The step's own screen: the public course page a card opened.
  await stepPicture();

  // A draft course staff made, and an address no course has, answer with the same not-found, and nothing of the draft shows.
  const draft = await staffCourse({
    slug: `test-ja1-draft-${RUN}`,
    title: `TEST J-academy-01 draft course ${RUN}`,
    pricing: 'free',
    publish: false,
  });
  const notFound = 'There is no published course at this address.';
  for (const unknown of [draft.slug, `test-ja1-none-${RUN}`, 'no-such-course', course.syllabus[0].slug]) {
    await page.goto(`/academy/learning/course/${unknown}`);
    await expect(page.getByText(notFound)).toBeVisible();
    await expect(page.getByText(draft.title)).toHaveCount(0);
  }
  await page.goto('/academy/learning');
  await expect(page.getByRole('link', { name: draft.title })).toHaveCount(0);

  // A paid course is never published without a price: staff are refused by name, and the course stays a draft.
  const unpriced = await staffCourse({
    slug: `test-ja1-unpriced-${RUN}`,
    title: `TEST J-academy-01 unpriced course ${RUN}`,
    pricing: 'paid',
    publish: false,
  });
  const refused = await staff('mutate', 'admin.setCourseState', {
    courseId: unpriced.id,
    to: 'published',
    revision: unpriced.revision,
    reason: `TEST ${J}: publish ${unpriced.slug}`,
  });
  expect(refused.status, JSON.stringify(refused.body).slice(0, 300)).not.toBe(200);
  expect(refused.body?.error?.data?.cause?.code).toBe('academy.price_unset');

  // A published paid course whose price staff then withdraw: its card and its page show the course, and no price figure anywhere.
  const paid = await staffCourse({
    slug: `test-ja1-paid-${RUN}`,
    title: `TEST J-academy-01 paid course ${RUN}`,
    pricing: 'paid',
    price: '25',
    priceAsset: 'USDT',
    publish: true,
  });
  expect((await door('publicAuthoredCourse', { slug: paid.slug })).price).toBe('25');
  const withdrawn = await staff('mutate', 'admin.withdrawCoursePrice', {
    courseId: paid.id,
    revision: paid.revision,
    reason: `TEST ${J}: withdraw the price of ${paid.slug}`,
  });
  expect(withdrawn.status, JSON.stringify(withdrawn.body).slice(0, 300)).toBe(200);
  expect(withdrawn.body.result.data).toMatchObject({ state: 'published', pricing: 'paid', price: null, priceAsset: null });
  await page.goto('/academy/learning');
  const authored = page.getByRole('list', { name: 'Courses from the Academy team' }).getByRole('listitem').filter({ hasText: paid.title });
  await expect(authored).toHaveCount(1);
  await expect(authored.getByTestId('academy-lms-meta')).toContainText('Paid, with no price set yet');
  await authored.getByRole('link', { name: paid.title }).click();
  await expect(page).toHaveURL(`/academy/learning/course/${paid.slug}`);
  const paidRoot = page.locator(`[data-academy-authored-course="${paid.slug}"]`);
  await expect(paidRoot.getByRole('heading', { name: paid.title })).toBeVisible();
  await expect(paidRoot).toContainText(`TEST ${paid.title}, made by staff for ${J}.`);
  await expect(paidRoot.getByText(`TEST First lesson of ${paid.title}`)).toBeVisible();
  await expect(paidRoot.getByText('Paid, with no price set yet')).toBeVisible();
  await expect(panelOf(paidRoot, 'Enrol').getByRole('link', { name: 'Sign in to enrol' })).toHaveAttribute('href', /^\/login/);
  await expect(paidRoot).not.toContainText(/\d+(\.\d+)? (USDT|USD|USDC)\b/);
  const answer = await door('publicAuthoredCourse', { slug: paid.slug });
  expect(answer.price).toBeNull();
});
