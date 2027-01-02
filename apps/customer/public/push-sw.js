function sameSite(href) {
  const inbox = new URL('/notifications', self.location.origin).href;
  if (typeof href !== 'string') return inbox;
  try {
    const url = new URL(href, self.location.origin);
    return url.origin === self.location.origin ? url.href : inbox;
  } catch {
    return inbox;
  }
}

self.addEventListener('install', () => {
  if (typeof self.skipWaiting === 'function') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  if (typeof self.clients?.claim === 'function') event.waitUntil(self.clients.claim());
});

async function openTarget(target) {
  if (typeof self.clients?.matchAll === 'function') {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const win of windows) {
      if (!win || typeof win.url !== 'string' || typeof win.navigate !== 'function') continue;
      try {
        if (new URL(win.url).origin !== self.location.origin) continue;
        await win.navigate(target);
        if (typeof win.focus === 'function') await win.focus().catch(() => {});
        return;
      } catch {
        // Uncontrolled or unnavigable tab: try another tab or fall back to openWindow(target).
      }
    }
  }
  await self.clients.openWindow(target);
}

/** Whether this device shows amounts. The app writes it down (`features/notifications/screen/push-amounts.ts`); as long as nobody can say, it doesn't. */
async function showsAmounts() {
  try {
    const kept = await (await self.caches.open('intafaced-push')).match('/push-amounts');
    return !!kept && (await kept.text()) === 'shown';
  } catch {
    return false;
  }
}

/** Somebody is looking at the app, which tells them itself. Safari takes the permission away from a worker that keeps quiet, so there it speaks. */
async function isLookedAt() {
  const agent = self.navigator?.userAgent;
  if (typeof agent !== 'string' || !/Chrome|Firefox/.test(agent) || typeof self.clients?.matchAll !== 'function') return false;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }).catch(() => []);
  return windows.some((win) => win?.focused === true && win.visibilityState === 'visible');
}

/**
 * One danger of an open trade can be told by a page of the app too (`live/lines/urgent-notice.ts`). Under one name the second replaces the first
 * silently, so the danger stands in the name: a forced close that gets near rings again after a missing stop.
 */
function nameOf(notice, href) {
  if (typeof notice.tag !== 'string') return {};
  if (!/^(?:forced(?::[23])?|unprotected)$/.test(notice.tag)) return { tag: notice.tag };
  const market = new URL(href).searchParams.get('symbol');
  return market ? { tag: `trade:${market}:${notice.tag}` } : {};
}

/** A moment as the app writes it: "19:24", and with the day when it isn't today. */
function hereAt(at) {
  const then = new Date(at);
  const clock = `${String(then.getHours()).padStart(2, '0')}:${String(then.getMinutes()).padStart(2, '0')}`;
  if (then.toDateString() === new Date().toDateString()) return clock;
  return `${then.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}, ${clock}`;
}

/** A time that the text names with its zone ("1 January 2027 at 11:24 UTC"), in the time of this device. As long as anything is amiss, the words stand. */
function inOwnTime(body, moment) {
  if (typeof moment?.text !== 'string' || !moment.text || typeof moment.at !== 'number' || Number.isNaN(new Date(moment.at).getTime()))
    return body;
  return body.split(moment.text).join(hereAt(moment.at));
}

const LATE_MS = 5 * 60_000;
/** A phone that was off gets its messages once it's back. "4% from a forced close" was true then, so the time stands in front of it. */
function whenOf(at) {
  if (typeof at !== 'number' || !(Date.now() - at > LATE_MS)) return '';
  return `${hereAt(at)} · `;
}

/**
 * The alarm of a host (`tooling/alarm/watch.mjs`), for the people who run it: it rings again until somebody answers, and the page for that may lie on
 * the other machine, because this one may be what is down. Nobody else is ever sent one.
 */
function alarmOf(notice) {
  const { alarm } = notice;
  if (!alarm || typeof alarm !== 'object' || typeof alarm.id !== 'string') return null;
  const answer = typeof alarm.answer === 'string' && /^https:\/\/[a-z0-9.-]+\/alarm\/answer\?/.test(alarm.answer) ? alarm.answer : null;
  return { tag: `alarm:${alarm.id}`, renotify: true, requireInteraction: answer !== null, data: { answer } };
}

async function show(notice, brand, href) {
  const alarm = alarmOf(notice);
  if (notice.calm === true && !alarm && (await isLookedAt())) return;
  const full = notice.full && typeof notice.full === 'object' && (await showsAmounts()) ? notice.full : notice;
  const title = typeof full.title === 'string' && full.title ? full.title : 'Notification';
  await self.registration.showNotification(title, {
    body: `${whenOf(notice.at)}${typeof full.body === 'string' ? inOwnTime(full.body, notice.moment) : ''}`,
    ...brand,
    ...nameOf(notice, href),
    data: { href },
    ...alarm,
  });
}

self.addEventListener('push', (event) => {
  let notice = {};
  try {
    notice = event.data ? event.data.json() : {};
  } catch {
    notice = { body: event.data ? event.data.text() : '' };
  }
  const body = typeof notice.body === 'string' ? notice.body : '';
  const rawHref =
    typeof notice.href === 'string' ? notice.href : notice.data && typeof notice.data.href === 'string' ? notice.data.href : undefined;
  const brand = { icon: '/brand/icon-192.png', badge: '/brand/badge-96.png' };
  const tasks = [show(notice, brand, sameSite(rawHref))];
  if (!rawHref && /\b\d{6}\b/.test(body) && typeof self.clients?.matchAll === 'function') {
    tasks.push(
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then((windows) => {
          for (const win of windows) win?.postMessage?.({ type: 'intafaced:push-verify', body });
        })
        .catch(() => {}),
    );
  }
  event.waitUntil(Promise.all(tasks));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const answer = event.notification.data?.answer;
  event.waitUntil(answer ? self.clients.openWindow(answer) : openTarget(sameSite(event.notification.data?.href)));
});
