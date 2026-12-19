import { actionById, exists, type FormSpec } from './actions';
import { normalizeAmountToken, type Result } from './search';
import { coinName, getWorld, n } from './store';

export type FieldId = 'amount' | 'unit' | 'from' | 'to';
export type Values = Partial<Record<FieldId, string>>;
export type RowField =
  | { id: 'amount'; kind: 'text'; hint: string; unit: string | null }
  | { id: Exclude<FieldId, 'amount'>; kind: 'choice'; hint: string; options: [value: string, label: string][]; preset?: string };

const MOST = 3;
const NONE: readonly RowField[] = [];

type Asks = { spec: FormSpec; openEnds: boolean };
function asksOf(r: Result | undefined): Asks | null {
  if (!r || r.off) return null;
  if (r.kind === 'form') return { spec: r.spec, openEnds: false };
  if (r.kind !== 'act' || !exists(r.thing)) return null;
  const action = actionById(r.action);
  if (!action || !('form' in action) || !action.form || !action.when(r.thing)) return null;
  return { spec: action.form(r.thing), openEnds: r.thing.kind === 'balance' };
}

const ACCOUNTS: [string, string][] = [
  ['spot', 'Spot to Futures'],
  ['futures', 'Futures to Spot'],
];

function assets(without: string | undefined): [string, string][] {
  const listed = getWorld().coins.slice(0, 5);
  return [['USDC', 'USDC'] as [string, string], ...listed.map((c): [string, string] => [c.coin, c.coin])].filter(([v]) => v !== without);
}

export function fieldsOf(r: Result | undefined, values: Values = {}): readonly RowField[] {
  const asks = asksOf(r);
  if (!asks) return NONE;
  const { spec, openEnds } = asks;
  if (!('amount' in spec ? !spec.amount : true)) return NONE;
  const amount = (unit: string | null, hint = 'Amount'): RowField => ({ id: 'amount', kind: 'text', hint, unit });
  const all: RowField[] = [];
  if (spec.form === 'trade' && spec.market !== 'perp') {
    const preset = spec.unit ?? (spec.side === 'buy' ? 'usdc' : 'coin');
    all.push(amount(null), {
      id: 'unit',
      kind: 'choice',
      hint: 'Typed in',
      preset,
      options: [
        ['usdc', 'USDC'],
        ['coin', spec.coin],
      ],
    });
  } else if (spec.form === 'move') {
    if (openEnds && r!.kind === 'act' && r!.thing.kind === 'balance' && r!.thing.account === 'cash')
      all.push({ id: 'from', kind: 'choice', hint: 'From', options: ACCOUNTS });
    all.push(amount('USDC'));
  } else if (spec.form === 'convert') {
    const from = openEnds ? values.from : spec.from;
    if (openEnds) all.push({ id: 'from', kind: 'choice', hint: 'From', options: assets(undefined) });
    if (r!.kind === 'act') all.push({ id: 'to', kind: 'choice', hint: 'To', options: assets(from) });
    all.push(amount(from || null));
  } else if (spec.form === 'alert') all.push(amount('USDC', 'Price'));
  return all.slice(0, MOST);
}

export const valueOf = (f: RowField, values: Values): string => values[f.id] ?? (f.kind === 'choice' ? (f.preset ?? '') : '');

const inDollars = (fields: readonly RowField[], values: Values): boolean => {
  const unit = fields.find((f) => f.id === 'unit');
  const amount = fields.find((f) => f.id === 'amount');
  return unit ? valueOf(unit, values) === 'usdc' : amount?.kind === 'text' && amount.unit === 'USDC';
};

export function wrongWith(f: RowField, fields: readonly RowField[], values: Values): 'missing' | string | null {
  const value = valueOf(f, values).trim();
  if (!value) return 'missing';
  if (f.kind === 'choice') return f.options.some(([v]) => v === value) ? null : 'missing';
  if (value.startsWith('$') && !inDollars(fields, values)) return 'Dollars don’t fit here. Type it without the $.';
  const read = normalizeAmountToken(value);
  if (read === null) return `“${value}” could mean more than one number. Type it like 1500 or 0.5.`;
  return n(read) > 0n ? null : 'missing';
}

export function withValue(r: Result | undefined, values: Values, id: FieldId, value: string): Values {
  const next: Values = { ...values, [id]: value };
  if (
    id === 'unit' &&
    value !==
      valueOf(
        fieldsOf(r, values).find((f) => f.id === 'unit')!,
        values,
      )
  )
    delete next.amount;
  if (id === 'from' && value !== values.from && fieldsOf(r, values).some((f) => f.id === 'to')) {
    delete next.amount;
    if (next.to === value) delete next.to;
  }
  return next;
}

export function filledSpec(r: Result | undefined, values: Values): FormSpec | null {
  const asks = asksOf(r);
  const fields = fieldsOf(r, values);
  if (!asks || !fields.length || fields.some((f) => wrongWith(f, fields, values) !== null)) return null;
  const amount = normalizeAmountToken(values.amount ?? '');
  if (amount === null) return null;
  const { spec } = asks;
  const pick = (id: FieldId) => {
    const f = fields.find((x) => x.id === id);
    return f && valueOf(f, values);
  };
  if (spec.form === 'trade' && spec.market !== 'perp') return { ...spec, amount, unit: pick('unit') === 'coin' ? 'coin' : 'usdc' };
  if (spec.form === 'move') return { ...spec, from: (pick('from') as 'spot' | 'futures' | undefined) ?? spec.from, amount };
  if (spec.form === 'convert') return { ...spec, from: pick('from') ?? spec.from, to: pick('to') ?? spec.to, amount };
  if (spec.form === 'alert') return { ...spec, amount };
  return null;
}

export const missingText = (f: RowField): string =>
  f.kind === 'choice' ? `Choose “${f.hint}” first.` : f.hint === 'Price' ? 'Type a price first.' : 'Type an amount first.';

export const choiceName = (label: string): string => (coinName(label) === label ? label : `${label} · ${coinName(label)}`);
