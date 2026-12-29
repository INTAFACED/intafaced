/**
 * Lazy wrappers for non-startup plug subsystems (`lasts`, `replay`, `shared`, `waits`) so their
 * contracts and logic stay out of `start` until a user actually triggers them (or `localStorage`
 * holds an in-flight wait try).
 */
import { dropSharedTrade, sharedTradeCode, subscribeSharedTrade } from '../../shared/shared-trade';
import type { Draft, Known, Live, MarketId, Outcome, Refused, Reviewed, Time, Underway } from '../plug';
import type { ReplayOwnOwner, ReplayPart } from '../plug/replay';
import type { Shared } from '../plug/shared';
import type { Wait, Waits } from '../plug/waits';
import type { createLasts } from './lasts';
import type { createWaits } from './waits';
import { cell } from './cell';
import { derive, lazyLive, type Store } from './store';

export function lazyLasts(load: () => Promise<ReturnType<typeof createLasts>>): ReturnType<typeof createLasts> {
  let inst: ReturnType<typeof createLasts> | null = null;
  let pending: Promise<ReturnType<typeof createLasts>> | null = null;
  const ensure = () => (inst ? Promise.resolve(inst) : (pending ??= load().then((m) => (inst = m), (e) => { pending = null; throw e; })));
  return {
    count: (draft) => ensure().then((m) => m.count(draft)),
    soon: (draft) => void ensure().then((m) => m.soon(draft)).catch(() => undefined),
    shown: (draft) => void ensure().then((m) => m.shown(draft)).catch(() => undefined),
    beside: async (draft, review) => {
      void ensure().then((m) => m.count(draft)).catch(() => undefined);
      return review;
    },
    lasts: (draft) => inst?.lasts(draft) ?? null,
  };
}

export function lazyReplay(load: () => Promise<ReplayPart>, owner?: Store<ReplayOwnOwner>): ReplayPart {
  let inst: ReplayPart | null = null;
  let pending: Promise<ReplayPart> | null = null;
  const ensure = () => (inst ? Promise.resolve(inst) : (pending ??= load().then((m) => (inst = m), (e) => { pending = null; throw e; })));
  const ownOwner: Live<ReplayOwnOwner> | undefined = owner
    ? derive((get): Known<ReplayOwnOwner> => ({ is: 'known', value: get(owner), at: 0 }))
    : undefined;
  return {
    ...(ownOwner ? { ownOwner } : {}),
    scenarios: () => ensure().then((m) => m.scenarios()),
    scenario: (id) => ensure().then((m) => m.scenario(id)),
    ahead: (from) => lazyLive<Time | null>(() => ensure().then((m) => m.ahead(from))),
    fromAddress: (from, opts) => ensure().then((m) => m.fromAddress(from, opts)),
    ownAccount: (opts) => ensure().then((m) => m.ownAccount(opts)),
    run: (args) => ensure().then((m) => m.run(args)),
  };
}

export function lazyShared(load: () => Promise<Shared>): Shared {
  let inst: Shared | null = null;
  let pending: Promise<Shared> | null = null;
  const ensure = () => (inst ? Promise.resolve(inst) : (pending ??= load().then((m) => (inst = m), (e) => { pending = null; throw e; })));
  let lastCode: string | null | undefined;
  let lastCame: Known<string | null> = { is: 'known', value: null, at: 0 };
  const came: Live<string | null> = {
    read: () => {
      const code = sharedTradeCode();
      if (code !== lastCode) {
        lastCode = code;
        lastCame = { is: 'known', value: code, at: 0 };
      }
      return lastCame;
    },
    watch: (onChange) => subscribeSharedTrade(onChange),
  };
  return {
    came,
    forget: () => (inst ? inst.forget() : dropSharedTrade()),
    link: (of) => lazyLive(() => ensure().then((m) => m.link(of))),
    plain: (of) => inst?.plain(of) ?? null,
    trade: (link) => lazyLive(() => ensure().then((m) => m.trade(link))),
    draft: (link, how) => {
      if (inst) return inst.draft(link, how);
      void ensure().catch(() => undefined);
      return { refused: 'next.shared_unread', words: 'Reading the shared trade…' };
    },
    take: (link, how) => ensure().then((m) => m.take(link, how)),
  };
}

function hasPendingWaitTries(): boolean {
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      if (localStorage.key(i)?.startsWith('if.wait.try.')) return true;
    }
  } catch {
    return true;
  }
  return false;
}

export function lazyWaits(
  load: () => Promise<ReturnType<typeof createWaits>>,
  fallbackReview: (draft: Draft) => Promise<Reviewed | Refused>,
  fallbackSend: (reviewed: Reviewed, underway?: Underway) => Promise<Outcome>,
): ReturnType<typeof createWaits> {
  const ready = cell<ReturnType<typeof createWaits> | null>({ is: 'known', value: null, at: 0 });
  let inst: ReturnType<typeof createWaits> | null = null;
  let pending: Promise<ReturnType<typeof createWaits>> | null = null;
  let started = false;
  let stopReal: (() => void) | null = null;

  const ensure = () => {
    if (inst) return Promise.resolve(inst);
    return (pending ??= load().then(
      (m) => {
        inst = m;
        if (started) stopReal = m.start();
        ready.set({ is: 'known', value: m, at: Date.now() });
        return m;
      },
      (e: unknown) => {
        pending = null;
        throw e;
      },
    ));
  };

  const list: Live<readonly Wait[]> = derive((get) => {
    const m = get(ready);
    return 'value' in m && m.value ? get(m.value.waits) : { is: 'known', value: [], at: 0 };
  });

  const waits: Waits = {
    read: list.read,
    watch(onChange) {
      if (!inst && hasPendingWaitTries()) void ensure().catch(() => undefined);
      return list.watch(onChange);
    },
    look(text: string, here: MarketId | null) {
      if (inst) return inst.waits.look(text, here);
      void ensure().catch(() => undefined);
      return null;
    },
    make: (ask, mode) => ensure().then((m) => m.waits.make(ask, mode)),
    change: (id, to) => ensure().then((m) => m.waits.change(id, to)),
    drop: (id) => ensure().then((m) => m.waits.drop(id)),
  };

  return {
    waits,
    review: (draft) => (draft.wait === undefined ? fallbackReview(draft) : ensure().then((m) => m.review(draft))),
    send: (reviewed, underway) =>
      reviewed.draft.wait === undefined ? fallbackSend(reviewed, underway) : ensure().then((m) => m.send(reviewed, underway)),
    start() {
      started = true;
      if (inst) stopReal = inst.start();
      else if (hasPendingWaitTries()) void ensure().catch(() => undefined);
      return () => {
        started = false;
        stopReal?.();
        stopReal = null;
      };
    },
  };
}
