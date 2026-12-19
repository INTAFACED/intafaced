import { accountRefSchema, parseRef, type AccountRef, type Ref } from './ref.js';
import { ACTIONS, type ActionPreset, type ActionSpec, type LinkActionId } from './registry.js';

function flat(value: unknown, name = ''): [string, string][] {
  if (value === undefined) return [];
  if (typeof value !== 'object' || value === null) return [[name, String(value)]];
  return Object.entries(value).flatMap(([key, inner]) => flat(inner, name === '' ? key : `${name}.${key}`));
}

export function actionUrl<Id extends LinkActionId>(link: {
  readonly id: Id;
  readonly account: AccountRef;
  readonly target: Ref;
  readonly preset?: ActionPreset<Id>;
}): string {
  const spec: Extract<ActionSpec, { kind: 'money' }> = ACTIONS[link.id];
  const account = accountRefSchema.parse(link.account);
  const thing = parseRef(link.target);
  if (!thing) throw new RangeError(`${JSON.stringify(link.target)} is not an address`);
  if (!spec.on.includes(thing.kind)) throw new RangeError(`${link.id} does not act on a ${thing.kind}`);
  if ('account' in thing && thing.account !== account) throw new RangeError(`${link.target} belongs to another account`);
  const preset = link.preset === undefined ? [] : flat(spec.preset.parse(link.preset));
  return `/act/${link.id}?${new URLSearchParams([['account', account], ['target', link.target], ...preset])}`;
}
