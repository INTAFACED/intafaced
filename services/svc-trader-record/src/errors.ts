/** The venue did not answer, or not in a way we understand. The work is tried again from where it was. */
export class VenueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VenueError';
  }
}

/** Nobody wants this reading any more: what it was for has been deleted. */
export class StoppedError extends Error {}

/** The venue answered, with something in it that we cannot read. Often only once: then it is as if it had not answered. */
export class UnreadableError extends VenueError {}
