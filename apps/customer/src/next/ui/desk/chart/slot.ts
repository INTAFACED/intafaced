/** A value that a small component follows without its parent. */
export class Slot<T> {
  private value: T;
  private readonly ears = new Set<() => void>();
  constructor(first: T) {
    this.value = first;
  }
  read = (): T => this.value;
  watch = (hear: () => void): (() => void) => {
    this.ears.add(hear);
    return () => void this.ears.delete(hear);
  };
  set(next: T): void {
    if (Object.is(next, this.value)) return;
    this.value = next;
    for (const hear of this.ears) hear();
  }
}
