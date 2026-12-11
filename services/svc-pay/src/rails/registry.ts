import { isLive, isUsable, supports, type RailAdapter, type RailCapability } from './rail-adapter.js';

export class UnknownRailError extends Error {
  readonly code = 'pay.rail_unknown';
  constructor(railId: string, known: readonly string[]) {
    super(`No rail adapter "${railId}". Registered: ${known.join(', ') || '(none)'}`);
    this.name = 'UnknownRailError';
  }
}

export class RailCapabilityError extends Error {
  readonly code = 'pay.rail_capability';
  constructor(railId: string, capability: RailCapability) {
    super(`Rail "${railId}" does not support ${capability}`);
    this.name = 'RailCapabilityError';
  }
}

export class RailRegistry {
  private readonly byId: ReadonlyMap<string, RailAdapter>;

  constructor(adapters: readonly RailAdapter[]) {
    const map = new Map<string, RailAdapter>();
    for (const adapter of adapters) {
      if (map.has(adapter.id)) {
        throw new Error(`Duplicate rail adapter id "${adapter.id}"`);
      }
      map.set(adapter.id, adapter);
    }
    this.byId = map;
  }

  ids(): string[] {
    return [...this.byId.keys()];
  }

  list(): RailAdapter[] {
    return [...this.byId.values()];
  }

  has(railId: string): boolean {
    return this.byId.has(railId);
  }

  get(railId: string): RailAdapter {
    const adapter = this.byId.get(railId);
    if (!adapter) throw new UnknownRailError(railId, this.ids());
    return adapter;
  }

  require(railId: string, capability: RailCapability): RailAdapter {
    const adapter = this.get(railId);
    if (!supports(adapter, capability)) throw new RailCapabilityError(railId, capability);
    return adapter;
  }

  usable(now: Date = new Date()): RailAdapter[] {
    return this.list().filter((a) => isUsable(a, now));
  }

  health(now: Date = new Date()) {
    return this.list().map((a) => ({ id: a.id, capabilities: a.capabilities, mode: a.mode, usable: isUsable(a, now), ...a.health() }));
  }

  live(): RailAdapter[] {
    return this.list().filter(isLive);
  }
}
