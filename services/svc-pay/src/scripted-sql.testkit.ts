export interface SqlCall {
  readonly text: string;
  readonly values: readonly unknown[];
}

export interface ScriptedSql<S> {
  readonly sql: S;
  readonly calls: SqlCall[];
}

export function scriptedSql<S = never>(answer?: (call: SqlCall) => readonly unknown[] | undefined): ScriptedSql<S>;
export function scriptedSql(answer: (call: SqlCall) => readonly unknown[] | undefined = () => []): ScriptedSql<unknown> {
  const calls: SqlCall[] = [];
  const run = (call: SqlCall): Promise<unknown[]> => {
    calls.push(call);
    return Promise.resolve([...(answer(call) ?? [])]);
  };
  const tag = (first: unknown, ...rest: unknown[]): unknown =>
    Array.isArray(first) && Object.prototype.hasOwnProperty.call(first, 'raw') ? run({ text: first.join('$?'), values: rest }) : first;
  const onSame = async (a: unknown, b?: unknown): Promise<unknown> => {
    const body = typeof a === 'function' ? a : b;
    if (typeof body !== 'function') throw new TypeError('scriptedSql: a transaction needs a body');
    return body(fake);
  };
  const fake = Object.assign(tag, {
    begin: onSame,
    savepoint: onSame,
    unsafe: (text: string, values: unknown[] = []) => run({ text, values }),
    json: (value: unknown) => value,
    array: (value: unknown) => value,
  });
  return { sql: fake, calls };
}
