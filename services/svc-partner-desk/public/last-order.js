/**
 * The orders of this member that nobody can say yet how they end, kept in the browser until it is clear. Until then no other one is
 * offered.
 *
 * Preparing sends nothing to Hyperliquid. From the moment an order is submitted it stands here under its own key, and from then on no
 * refusal clears it, whatever it says: only an answer that shows this very order does. The one exception is the first try. If the
 * service itself refuses that one, it has looked, and nothing left. Every tab sees all entries, and only ever writes the one it is
 * asking about.
 */

/** Whether nobody can say yet how this order ends. The service decides that; one that is only prepared can still be sent. */
export const inDoubt = (order) => order.state === 'prepared' || order.inDoubt;

/** No answer from the service about what was asked. */
const isRefusal = (error) => Boolean(error.code) && !['internal', 'session.required'].includes(error.code);
/** Later the same order may go. Everything else has to be made anew. */
const isBusy = (error) => ['venue.unavailable', 'account.too_many_requests'].includes(error.code);

/**
 * `entries` holds them all, for every tab: all() gives them back, set(key, entry), remove(key). `alone` runs one thing at a time over all
 * tabs. `sign` checks what it signs, and throws if that is not what was shown.
 */
export function lastOrder({ entries, alone, api, newKey, sign }) {
  /** The order of this tab that was not sent, for the next try. It costs no new questions. */
  let mine = null;
  const unclear = () => entries.all()[0] ?? null;
  const show = (last, order) => {
    if (inDoubt(order)) entries.set(last.key, { key: last.key, order: last.order, id: order.id });
    else entries.remove(last.key);
    mine = null;
    return order;
  };
  const prepare = (last) => api('POST', '/v1/orders/prepare', last.order, { 'idempotency-key': last.key });
  const send = async (last, prepared, firstTry) => {
    if (prepared.order.state !== 'prepared') return show(last, prepared.order);
    const signature = await sign(prepared);
    entries.set(last.key, { key: last.key, order: last.order, id: prepared.order.id });
    try {
      return show(last, await api('POST', `/v1/orders/${prepared.order.id}/submit`, { signature, attempt: prepared.attempt ?? 0 }));
    } catch (error) {
      if (firstTry && isRefusal(error)) {
        entries.remove(last.key);
        if (!isBusy(error)) mine = null;
      }
      throw error;
    }
  };
  const askNow = async () => {
    const last = unclear();
    // Another tab has cleared it in the meantime.
    if (last === null) return null;
    if (last.id) {
      const order = await api('GET', `/v1/orders/${last.id}`);
      if (order.state !== 'prepared') return show(last, order);
    }
    return send(last, await prepare(last), false);
  };
  return {
    unclear,
    /** Asks about the order that is unclear. If it never left, the very same one is sent now. It can never become a second one. */
    ask: () => alone(askNow),
    place: (order) =>
      alone(async () => {
        if (unclear() !== null) return askNow();
        if (mine === null || JSON.stringify(mine.order) !== JSON.stringify(order)) mine = { key: newKey(), order };
        const last = mine;
        let prepared;
        try {
          prepared = await prepare(last);
        } catch (error) {
          if (isRefusal(error) && !isBusy(error)) mine = null;
          throw error;
        }
        return send(last, prepared, true);
      }),
    /** The list of orders shows them too. Gives back what it says about the one that is still unclear. */
    see(orders) {
      for (const { key, id } of entries.all()) {
        const order = id && orders.find((o) => o.id === id);
        if (order && !inDoubt(order)) entries.remove(key);
      }
      const last = unclear();
      return (last?.id && orders.find((o) => o.id === last.id)) || null;
    },
    /** Only on the member's own word, after they have read why nobody can say it. */
    letGo: (key) => entries.remove(key),
  };
}
