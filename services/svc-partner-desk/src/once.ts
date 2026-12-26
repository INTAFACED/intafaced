/**
 * One at a time for each thing. The same request twice at once gets the same answer. Otherwise one could read "nothing was sent" while
 * the other one sends it.
 */
export class Once<T> {
  private readonly running = new Map<string, { readonly same: string; readonly answer: Promise<T> }>();

  async run(thing: string, same: string, work: () => Promise<T>): Promise<T> {
    for (let other = this.running.get(thing); other !== undefined; other = this.running.get(thing)) {
      if (other.same === same) return other.answer;
      await other.answer.catch(() => undefined);
    }
    const answer = work().finally(() => this.running.delete(thing));
    this.running.set(thing, { same, answer });
    return answer;
  }
}
