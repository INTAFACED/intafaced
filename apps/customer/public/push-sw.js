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

self.addEventListener('push', (event) => {
  let notice = {};
  try {
    notice = event.data ? event.data.json() : {};
  } catch {
    notice = { body: event.data ? event.data.text() : '' };
  }
  const title = typeof notice.title === 'string' && notice.title ? notice.title : 'Notification';
  const body = typeof notice.body === 'string' ? notice.body : '';
  const rawHref =
    typeof notice.href === 'string' ? notice.href : notice.data && typeof notice.data.href === 'string' ? notice.data.href : undefined;
  const brand = { icon: '/brand/icon-192.png', badge: '/brand/badge-96.png' };
  const tasks = [self.registration.showNotification(title, { body, ...brand, data: { href: sameSite(rawHref) } })];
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
  event.waitUntil(openTarget(sameSite(event.notification.data?.href)));
});
