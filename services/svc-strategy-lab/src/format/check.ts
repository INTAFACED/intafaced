import { createHash } from 'node:crypto';
import { parseAmount } from '@intafaced/money-math';
import {
  FUNCTIONS,
  MAX_LENGTH,
  MAX_NODES,
  YES_NO_FUNCTIONS,
  strategySchema,
  type Expr,
  type FunctionName,
  type Problem,
  type Rules,
  type Strategy,
} from '@intafaced/strategy-lab-contract';
import { need } from '../fx.js';
import { Refusal } from '../refusal.js';

export type Kind = 'number' | 'yes or no';

/** The venue takes no smaller order. */
export const SMALLEST_USD = parseAmount('10');

export class Wrong extends Error {}

/** What an expression gives, or why it makes no sense. */
export function kindOf(e: Expr, inputs: ReadonlyMap<string, string>, lines: ReadonlyMap<string, Kind>): Kind {
  const number = (x: Expr, where: string): void => {
    if (kindOf(x, inputs, lines) !== 'number') throw new Wrong(`${where} needs a number, not a yes or no`);
  };
  const yesNo = (x: Expr, where: string): void => {
    if (kindOf(x, inputs, lines) !== 'yes or no') throw new Wrong(`${where} needs a yes or no, not a number`);
  };
  if ('num' in e || 'price' in e || 'held' in e || 'clock' in e || 'day' in e) return 'number';
  if ('yes' in e || 'position' in e) return 'yes or no';
  if ('input' in e) {
    if (!inputs.has(e.input)) throw new Wrong(`there is no input called ${e.input}`);
    return 'number';
  }
  if ('line' in e) {
    const kind = lines.get(e.line);
    if (kind === undefined) throw new Wrong(`the line ${e.line} is not defined before it is used`);
    return kind;
  }
  if ('fn' in e) {
    const takes = FUNCTIONS[e.fn];
    if (e.args.length !== takes.length) throw new Wrong(`${e.fn} takes ${takes.length} values, not ${e.args.length}`);
    takes.forEach((what, i) => {
      if (what === 'length') lengthOf(need(e.args[i]), inputs, { where: e.fn });
      else number(need(e.args[i]), e.fn);
    });
    return YES_NO_FUNCTIONS.includes(e.fn) ? 'yes or no' : 'number';
  }
  if ('op' in e) {
    if (e.op === 'and' || e.op === 'or') {
      yesNo(e.a, e.op);
      yesNo(e.b, e.op);
      return 'yes or no';
    }
    number(e.a, e.op);
    number(e.b, e.op);
    return ['+', '-', '*', '/'].includes(e.op) ? 'number' : 'yes or no';
  }
  if ('not' in e) {
    yesNo(e.not, 'not');
    return 'yes or no';
  }
  if ('neg' in e) {
    number(e.neg, 'minus');
    return 'number';
  }
  if ('when' in e) {
    yesNo(e.when, 'a choice');
    const kind = kindOf(e.so, inputs, lines);
    if (kindOf(e.else, inputs, lines) !== kind) throw new Wrong('both sides of a choice must give the same kind of value');
    return kind;
  }
  return kindOf('atEntry' in e ? e.atEntry : e.of, inputs, lines);
}

/** Which of its values is a length. -1: none. */
export const lengthPlace = (fn: FunctionName): number => FUNCTIONS[fn].findIndex((what) => what === 'length');

/** Lengths are whole numbers of candles known before the first candle. */
export function lengthOf(
  e: Expr,
  inputs: ReadonlyMap<string, string>,
  { where, most = MAX_LENGTH }: { where: string; most?: number },
): number {
  const text = 'num' in e ? e.num : 'input' in e ? inputs.get(e.input) : undefined;
  if (text === undefined) throw new Wrong(`the length of ${where} must be a number or an input`);
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1 || n > most) {
    throw new Wrong(`the length of ${where} must be a whole number from 1 to ${most}, not ${text}`);
  }
  return n;
}

export function childrenOf(e: Expr): readonly Expr[] {
  if ('fn' in e) return e.args;
  if ('op' in e) return [e.a, e.b];
  if ('not' in e) return [e.not];
  if ('neg' in e) return [e.neg];
  if ('when' in e) return [e.when, e.so, e.else];
  if ('of' in e) return [e.of];
  if ('atEntry' in e) return [e.atEntry];
  return [];
}
/** Counts no further than needed: parts can be shared, and counting them all could take longer than the world has. */
export function tooLarge(expressions: readonly Expr[]): boolean {
  let left = MAX_NODES;
  const queue = [...expressions];
  for (let e = queue.pop(); e !== undefined; e = queue.pop()) {
    if ((left -= 1) < 0) return true;
    queue.push(...childrenOf(e));
  }
  return false;
}

export const SIGNALS = ['enterLong', 'exitLong', 'enterShort', 'exitShort'] as const;
export const exprsOf = (rules: Rules): Expr[] => [...rules.lines.map((l) => l.is), ...SIGNALS.flatMap((s) => rules[s] ?? [])];
export const inputsOf = (signal: { inputs: readonly { name: string; value: string }[] }): Map<string, string> =>
  new Map(signal.inputs.map((i) => [i.name, i.value]));

function rulesProblems(rules: Rules): string[] {
  const problems: string[] = [];
  const attempt = (where: string, work: () => void): void => {
    try {
      work();
    } catch (error) {
      if (!(error instanceof Wrong)) throw error;
      problems.push(`${where}: ${error.message}`);
    }
  };
  const inputs = inputsOf(rules);
  if (inputs.size !== rules.inputs.length) problems.push('two inputs have the same name');
  if (tooLarge(exprsOf(rules))) return ['the strategy is too large'];
  const lines = new Map<string, Kind>();
  for (const line of rules.lines) {
    if (lines.has(line.name)) problems.push(`two lines are called ${line.name}`);
    attempt(line.name, () => lines.set(line.name, kindOf(line.is, inputs, lines)));
  }
  for (const s of SIGNALS) {
    const e = rules[s];
    if (e === undefined) continue;
    attempt(s, () => {
      if (kindOf(e, inputs, lines) !== 'yes or no') throw new Wrong('must be a yes or no');
    });
  }
  if (rules.enterLong === undefined && rules.enterShort === undefined) problems.push('nothing says when to buy or to sell short');
  if (rules.exitLong !== undefined && rules.enterLong === undefined)
    problems.push('it says when to leave a long position, but never opens one');
  if (rules.exitShort !== undefined && rules.enterShort === undefined)
    problems.push('it says when to leave a short position, but never opens one');
  return problems;
}

/** The only door into the lab: whatever wrote the strategy, it is read and checked here. */
export function checkedStrategy(value: unknown): Strategy {
  const read = strategySchema.safeParse(value);
  if (!read.success) {
    const problems = read.error.issues
      .slice(0, 20)
      .map((i): Problem => ({ line: null, text: i.path.join('.') || 'the format', why: i.message }));
    throw new Refusal('lab.format_invalid', `this is not the strategy format: ${problems[0]?.text}: ${problems[0]?.why}`, { problems });
  }
  const s = read.data;
  const problems: string[] = [];
  if ('usd' in s.size) {
    if (parseAmount(s.size.usd) < SMALLEST_USD) problems.push('size: the venue takes no order under $10');
  } else {
    const percent = parseAmount(s.size.percentOfMoney);
    if (percent <= 0n || percent > parseAmount('100'))
      problems.push('size: a share of the money is above 0 and at most 100 percent. The lab does not borrow');
  }
  const stop = parseAmount(s.stopPercent);
  if (stop < parseAmount('0.1') || stop > parseAmount('50')) problems.push('stop: between 0.1 and 50 percent');
  if (
    s.takeProfitPercent !== undefined &&
    (parseAmount(s.takeProfitPercent) <= 0n || parseAmount(s.takeProfitPercent) > parseAmount('1000'))
  ) {
    problems.push('target: above 0 and at most 1000 percent');
  }
  if (s.signal.kind === 'rules') problems.push(...rulesProblems(s.signal));
  else if (inputsOf(s.signal).size !== s.signal.inputs.length) problems.push('two inputs have the same name');
  const [first] = problems;
  if (first !== undefined) {
    throw new Refusal('lab.format_invalid', first, { problems: problems.map((why) => ({ line: null, text: '', why })) });
  }
  return s;
}

/** The same content gives the same text, whatever order the keys came in. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    return `{${entries
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}
export const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** What the strategy does, without its name: a new name is not a new strategy. */
export const strategyHash = ({ name: _name, ...rest }: Strategy): string => sha256(canonical(rest));

/** Candles until the averages have settled, for a run that starts now. */
export function warmUpOf(strategy: Strategy): number {
  if (strategy.signal.kind === 'code') return 1_000;
  const { signal } = strategy;
  const inputs = inputsOf(signal);
  const lines = new Map<string, number>();
  const candles = (e: Expr): number => {
    if ('line' in e) return lines.get(e.line) ?? 0;
    const inner = Math.max(0, ...childrenOf(e).map(candles));
    if ('of' in e) return inner + e.ago;
    if (!('fn' in e)) return inner;
    const i = lengthPlace(e.fn);
    if (i < 0) return inner + 1;
    const n = lengthOf(need(e.args[i]), inputs, { where: e.fn });
    return inner + (['ema', 'rma', 'rsi', 'atr', 'supertrend'].includes(e.fn) ? 6 * n : n + 1);
  };
  for (const line of signal.lines) lines.set(line.name, candles(line.is));
  return Math.min(4_000, 10 + Math.max(...exprsOf(signal).map(candles)));
}
