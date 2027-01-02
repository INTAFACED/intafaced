/**
 * Whether a message on this device's locked screen may hold amounts. The worker that shows it (`public/push-sw.js`) can't read this app's settings,
 * so they are written down where it can. Where nothing stands, it shows none.
 */
export async function tellWorkerAmounts(shown: boolean): Promise<void> {
  try {
    if (typeof caches === 'undefined') return;
    const kept = await caches.open('intafaced-push');
    await kept.put('/push-amounts', new Response(shown ? 'shown' : 'hidden'));
  } catch {}
}
