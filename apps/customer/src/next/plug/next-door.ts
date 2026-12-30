/** Rooms of ours that stand beside the app, each a service of its own, and run right now: `plug.nextDoor`. One that is off or down isn't in it. */
export interface NextDoor {
  readonly name: string;
  /** Where its own page is. Absent: it has none, and its screen is in this app. */
  readonly page?: string;
}
