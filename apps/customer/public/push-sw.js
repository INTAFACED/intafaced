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

self.addEventListener('push', (event) => {
  let notice = {};
  try {
    notice = event.data ? event.data.json() : {};
  } catch {
    notice = { body: event.data ? event.data.text() : '' };
  }
  const title = typeof notice.title === 'string' && notice.title ? notice.title : 'Notification';
  const body = typeof notice.body === 'string' ? notice.body : '';
  const brand = { icon: '/brand/icon-192.png', badge: '/brand/badge-96.png' };
  event.waitUntil(self.registration.showNotification(title, { body, ...brand, data: { href: sameSite(notice.href) } }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(self.clients.openWindow(sameSite(event.notification.data?.href)));
});
