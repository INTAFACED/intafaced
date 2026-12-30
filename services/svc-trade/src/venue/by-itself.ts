import type { PreparedActionStore } from './prepared-action-store.js';

/** Everything that opens something for a person without them. A new one gets its name here, or the door sends nothing of it. */
export const SENDERS = ['strategy', 'recurring_buy', 'order_in_parts', 'agent_plan', 'assistant', 'armed_entry'] as const;
export type Sender = (typeof SENDERS)[number];

/** One of them: this run, this plan, this key. */
export interface Switch {
  readonly sender: Sender;
  readonly id: string;
}

/** That it was on when an order of it was decided. `stops`: how often it had been turned off until then. */
export interface Decision extends Switch {
  readonly stops: string;
}

/** Who sends an order that our own key signs: something that trades by itself, or the person, who pressed for just this one. */
export type SentBy = Decision | 'hand';

export const strategySwitch = ({ runId }: { readonly runId: string }): Switch => ({ sender: 'strategy', id: runId });

const EVERYTHING = 'everything';
export const nameOf = ({ sender, id }: Switch): string => `${sender}:${id}`;
/** What turns it off: its own switch, and the one for everything. */
export const switchesOf = (one: Switch): readonly string[] => [EVERYTHING, nameOf(one)];

/** It was turned off after its order was decided, so the order is not signed. */
export class TurnedOff extends Error {
  constructor(readonly by: Switch) {
    super('it was turned off before this was signed, so nothing was sent');
    this.name = 'TurnedOff';
  }
}

const switchNamed = (name: string): Switch | null => {
  const at = name.indexOf(':');
  const sender = SENDERS.find((one) => one === name.slice(0, at));
  return sender === undefined ? null : { sender, id: name.slice(at + 1) };
};

/**
 * "Off" for whatever trades by itself, in every process at once. Whoever decides an order keeps how often it had been turned off by then, and the
 * signature is stored only while that is still so (`signOnce`). Turning it off waits for the signatures that are being stored at that moment. So after
 * `off` every order of it is either signed, and `left` names it until the exchange has answered, or it never leaves.
 */
export class ByItself {
  constructor(
    private readonly store: Pick<PreparedActionStore, 'stopsOf' | 'noteStop' | 'unansweredByItself'>,
    private readonly mayStillLand: (userId: string, actionKey: string) => Promise<boolean>,
  ) {}

  /** `isOn` is asked after the stops were read, so that no stop falls between the two. Null: it is off. */
  async decide(userId: string, { sender, id }: Switch, isOn: () => Promise<boolean>): Promise<Decision | null> {
    const stops = await this.store.stopsOf(userId, switchesOf({ sender, id }));
    return (await isOn()) ? { sender, id, stops } : null;
  }

  /** Called once it stands written that it is off. Null: everything of this person. */
  async off(userId: string, which: Switch | null): Promise<void> {
    await this.store.noteStop(userId, which ? nameOf(which) : EVERYTHING);
  }

  /** What signed something that may still go through. */
  async left(userId: string): Promise<readonly Switch[]> {
    const open = await this.store.unansweredByItself(userId);
    const may = await Promise.all(open.map(({ businessKey }) => this.mayStillLand(userId, businessKey)));
    const names = new Set(open.filter((_one, at) => may[at]).map(({ sentBy }) => sentBy));
    return [...names].map(switchNamed).filter((one) => one !== null);
  }
}
