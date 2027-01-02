/** How a kept-alive connection that the other side closed shows itself: before the close is read, or after. */
const CLOSED = new Set(['UND_ERR_SOCKET', 'ECONNRESET']);
/** One machine that stands still leaves several closed connections behind, and each one can meet a question. */
const TRIES = 3;

/**
 * A `read` whose connection had been closed by the venue is asked again on a new one: after a restart, or when the machine stood
 * still for longer than the venue keeps a silent connection (#23028: 10 seconds). It changes nothing, so asking twice can't double
 * anything. What may change something is sent once, whatever happens, and a venue that is down (`ECONNREFUSED`) fails at once.
 */
export async function askVenue(send, { read }) {
  for (let tries = 1; ; tries += 1) {
    try {
      return await send();
    } catch (err) {
      if (!read || tries >= TRIES || !CLOSED.has(err?.cause?.code)) throw err;
    }
  }
}
