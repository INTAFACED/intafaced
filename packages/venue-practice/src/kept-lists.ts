/**
 * An account's long lists as they were last read out, until the account changes: open pages ask for them again and again. Each list
 * is frozen, so the answer that carries it is packed only once too.
 */
export class KeptLists<T> {
  private readonly byAccount = new Map<number, Map<string, readonly T[]>>();

  list(no: number, name: string, make: () => readonly T[]): readonly T[] {
    const lists = this.byAccount.get(no) ?? new Map<string, readonly T[]>();
    this.byAccount.set(no, lists);
    const list = lists.get(name) ?? Object.freeze(make());
    lists.set(name, list);
    return list;
  }

  since(no: number, since: number, { at, all }: { readonly at: (row: T) => Date; readonly all: () => readonly T[] }): readonly T[] {
    const rows = this.list(no, 'all', all).filter((row) => at(row).getTime() >= since);
    // Two moments with as many rows after them have the same rows after them.
    return this.list(no, String(rows.length), () => rows);
  }

  forget(no: number): void {
    this.byAccount.delete(no);
  }
}
