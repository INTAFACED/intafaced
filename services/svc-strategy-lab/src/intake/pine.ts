import { formatAmount, parseAmount } from '@intafaced/money-math';
import {
  FUNCTIONS,
  MAX_INPUTS,
  MAX_LENGTH,
  MAX_LINES,
  OPERATORS,
  PRICE_SERIES,
  type Expr,
  type FunctionName,
  type Operator,
  type PriceSeries,
  type Problem,
  type Rules,
  type Settings,
} from '@intafaced/strategy-lab-contract';
import { childrenOf, kindOf, lengthPlace, tooLarge, Wrong, type Kind as Gives } from '../format/check.js';
import { whyNoStart } from '../format/start-money.js';
import { TooBig, need, over, times, whole } from '../fx.js';
import { calculate } from '../signal/rules.js';

/**
 * A named subset of Pine v5 and v6, read into the strict format. The whole list is in README.md. A line the lab cannot read is refused with
 * its number when an order depends on it, also through other lines. When no order does, it is left out and said so.
 */

export interface FromPine {
  readonly rules: Rules | null;
  readonly settings: Settings;
  readonly name: string | null;
  readonly problems: Problem[];
  readonly notes: Problem[];
  /** `initial_capital`, where it is a plain number of dollars. */
  readonly startMoney?: string;
}

class Refused extends Error {
  constructor(
    readonly line: number,
    message: string,
    /** The lines it really comes from, when that is not this one. */
    readonly causes: readonly Problem[] = [],
  ) {
    super(message);
  }
}

// ---- words of the language ----

type Kind = 'number' | 'text' | 'name' | 'sign' | 'colour';
interface Token {
  readonly kind: Kind;
  readonly text: string;
  readonly line: number;
}
/** One statement: a line with those that continue it, and how far it is indented. */
interface Line {
  readonly indent: number;
  readonly line: number;
  readonly tokens: Token[];
}

const SIGNS = [
  '=>',
  ':=',
  '==',
  '!=',
  '<=',
  '>=',
  '+=',
  '-=',
  '*=',
  '/=',
  '%=',
  '+',
  '-',
  '*',
  '/',
  '%',
  '<',
  '>',
  '=',
  '?',
  ':',
  '(',
  ')',
  '[',
  ']',
  ',',
  '.',
];

function tokensOf(raw: string, line: number): Token[] {
  const out: Token[] = [];
  let i = 0;
  const take = (kind: Kind, text: string): void => {
    out.push({ kind, text, line });
    i += text.length;
  };
  while (i < raw.length) {
    const c = need(raw[i]);
    if (/\s/.test(c)) {
      i += 1;
      continue;
    }
    if (raw.startsWith('//', i)) break;
    if (c === '"' || c === "'") {
      let end = i + 1;
      while (end < raw.length && raw[end] !== c) end += raw[end] === '\\' ? 2 : 1;
      if (end >= raw.length) throw new Refused(line, 'this text has no closing quote');
      out.push({ kind: 'text', text: raw.slice(i + 1, end), line });
      i = end + 1;
      continue;
    }
    const rest = raw.slice(i);
    const colour = /^#([0-9A-Fa-f]{8}|[0-9A-Fa-f]{6})(?!\w)/.exec(rest);
    const number = /^(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?/i.exec(rest);
    // `ta.sma` and `strategy.position_size` are one name.
    const name = /^[A-Za-z_]\w*(\.[A-Za-z_]\w*)*/.exec(rest);
    const sign = SIGNS.find((s) => rest.startsWith(s));
    if (colour) take('colour', colour[0]);
    else if (number) take('number', number[0]);
    else if (name) take('name', name[0]);
    else if (sign !== undefined) take('sign', sign);
    else throw new Refused(line, `the sign ${JSON.stringify(c)} is not supported`);
  }
  return out;
}

/** A number written out in full. One with a point or an exponent keeps its point, because version 5 divides whole numbers differently. */
function numberOf({ text, line }: Token): string {
  const [, front = '', back = '', power = ''] = /^(\d*)\.?(\d*)(?:e([+-]?\d+))?$/i.exec(text) ?? [];
  const by = Number(power);
  let out = text;
  if (Math.abs(by) < 40 && /[.e]/i.test(text)) {
    const digits = `${'0'.repeat(Math.max(0, -by))}${front}${back.padEnd(Math.max(0, by), '0')}`;
    const point = Math.max(0, -by) + front.length + by;
    out = `${digits.slice(0, point).replace(/^0+(?=\d)/, '') || '0'}.${digits.slice(point) || '0'}`;
    if (power !== '') out = out.replace(/(\.\d+?)0+$/, '$1');
  }
  if (!/^\d{1,15}(\.\d{1,8})?$/.test(out)) throw new Refused(line, 'a number has at most 15 digits before the point and 8 after it');
  return out;
}

/** Where the first of these signs stands outside all brackets, or -1. */
function signAt(tokens: readonly Token[], ...signs: string[]): number {
  let depth = 0;
  return tokens.findIndex(({ kind, text }) => {
    if (kind !== 'sign') return false;
    if (text === '(' || text === '[') depth += 1;
    if (text === ')' || text === ']') depth -= 1;
    return depth === 0 && signs.includes(text);
  });
}

/** `a = 1, b = 2` is two statements. */
function apart(line: Line): Line[] {
  const at = /^(map|array|matrix)$/.test(line.tokens[0]?.text ?? '') ? -1 : signAt(line.tokens, ',');
  if (at < 0) return line.tokens.length === 0 ? [] : [line];
  const [one, two] = [line.tokens.slice(0, at), line.tokens.slice(at + 1)];
  return [
    { ...line, tokens: one },
    { ...line, line: two[0]?.line ?? line.line, tokens: two },
  ].flatMap(apart);
}

function linesOf(source: string): Line[] {
  const lines: Line[] = [];
  let depth = 0;
  source.split('\n').forEach((raw, i) => {
    const tokens = tokensOf(raw, i + 1);
    if (tokens.length === 0) return;
    const indent = (/^[ \t]*/.exec(raw)?.[0] ?? '').replace(/\t/g, '    ').length;
    const last = lines[lines.length - 1];
    // Inside brackets, or indented by something else than whole steps of four: the statement before goes on.
    if (last !== undefined && (depth > 0 || indent % 4 !== 0)) last.tokens.push(...tokens);
    else lines.push({ indent, line: i + 1, tokens: [...tokens] });
    for (const t of tokens)
      depth = Math.max(
        0,
        depth + (t.kind !== 'sign' ? 0 : t.text === '(' || t.text === '[' ? 1 : t.text === ')' || t.text === ']' ? -1 : 0),
      );
  });
  // It would swallow everything after it.
  if (depth > 0) throw new Refused(lines[lines.length - 1]?.line ?? 0, 'a bracket is not closed');
  return lines.flatMap((l) => (signAt(l.tokens, '=>') >= 0 ? [l] : apart(l)));
}

interface Part {
  readonly head: Line;
  /** What is indented under it. */
  readonly body: readonly Line[];
}
/** A line with what is indented under it, and for an `if` its `else` parts. */
interface Statement extends Part {
  readonly more: Part[];
}

const isPrice = (name: string): name is PriceSeries => PRICE_SERIES.some((known) => known === name);

/** The left and the right side. */
interface Two {
  readonly a: Expr;
  readonly b: Expr;
}

const isWord = (t: Token | undefined, ...words: string[]): boolean => t?.kind === 'name' && words.includes(t.text);

function statementsOf(lines: readonly Line[]): Statement[] {
  const out: Statement[] = [];
  for (let i = 0; i < lines.length;) {
    const head = need(lines[i]);
    let end = i + 1;
    while (end < lines.length && need(lines[end]).indent > head.indent) end += 1;
    const part = { head, body: lines.slice(i + 1, end) };
    const last = out[out.length - 1];
    if (isWord(head.tokens[0], 'else') && last?.head.indent === head.indent && last.head.tokens.some((t) => isWord(t, 'if')))
      last.more.push(part);
    else out.push({ ...part, more: [] });
    i = end;
  }
  return out;
}
const allTokens = (s: Statement): Token[] => [s, ...s.more].flatMap((p) => [p.head, ...p.body].flatMap((l) => l.tokens));
const CHANGES = [':=', '+=', '-=', '*=', '/=', '%='];
/** Every name that gets another value somewhere in here. */
const changedIn = (tokens: readonly Token[]): string[] =>
  tokens.flatMap((t, i) =>
    t.kind === 'sign' && CHANGES.includes(t.text) && tokens[i - 1]?.kind === 'name' ? [need(tokens[i - 1]).text] : [],
  );

// ---- what the names mean ----

const DRAWS =
  /^(plot|plotshape|plotchar|plotarrow|plotbar|plotcandle|bgcolor|barcolor|hline|fill|alertcondition|alert|(color|label|line|box|table|polyline|linefill)\..*)$/;
const TA: Record<string, FunctionName> = {
  'ta.sma': 'sma',
  'ta.ema': 'ema',
  'ta.rma': 'rma',
  'ta.wma': 'wma',
  'ta.rsi': 'rsi',
  'ta.stdev': 'stdev',
  'ta.highest': 'highest',
  'ta.lowest': 'lowest',
  'ta.change': 'change',
  'ta.mom': 'change',
  'ta.atr': 'atr',
  'ta.crossover': 'crossover',
  'ta.crossunder': 'crossunder',
  'math.max': 'max',
  'math.min': 'min',
  'math.abs': 'abs',
};
/** Refused wherever they stand, also in a line no order depends on. */
const FORWARD: Record<string, string> = {
  'request.security': 'it reads another market or candle length, and can show prices from the future',
  'request.security_lower_tf': 'it reads another candle length',
  'barmerge.lookahead_on': 'it looks ahead',
};
/** What may stand in strategy(...), in the order Pine takes it without names. Checked below, or without any effect on what it trades. */
const HEAD = [
  'title',
  'shorttitle',
  'overlay',
  'format',
  'precision',
  'scale',
  'pyramiding',
  'calc_on_order_fills',
  'calc_on_every_tick',
  'max_bars_back',
  'backtest_fill_limits_assumption',
  'default_qty_type',
  'default_qty_value',
  'initial_capital',
  'currency',
  'slippage',
  'commission_type',
  'commission_value',
  'process_orders_on_close',
  'close_entries_rule',
  'margin_long',
  'margin_short',
  'explicit_plot_zorder',
  'max_lines_count',
  'max_labels_count',
  'max_boxes_count',
  'calc_bars_count',
  'risk_free_rate',
  'use_bar_magnifier',
  'fill_orders_on_standard_ohlc',
  'max_polylines_count',
  'dynamic_requests',
  'behind_chart',
];
/** Said in a note, because the lab does these its own way. */
const OURS = [
  'commission_type',
  'commission_value',
  'slippage',
  'initial_capital',
  'currency',
  'margin_long',
  'margin_short',
  'backtest_fill_limits_assumption',
  'close_entries_rule',
  'calc_bars_count',
  'use_bar_magnifier',
  'fill_orders_on_standard_ohlc',
];
const EXIT = [
  'id',
  'from_entry',
  'qty',
  'qty_percent',
  'profit',
  'limit',
  'loss',
  'stop',
  'trail_price',
  'trail_points',
  'trail_offset',
  'oca_name',
];
const WHY: Record<string, string> = {
  qty: 'the size comes from the settings below the text, not from the order',
  qty_percent: 'closing a part of the position is not supported',
  limit: 'orders that rest on the book are not supported',
  stop: 'orders that wait for a price are not supported',
};
/** Words that change what is traded, or end the script. They are never left out. */
const ORDERS = /^(strategy\.(entry|order|exit|close|close_all|cancel|cancel_all|risk\..*)|runtime\.error)$/;

interface Call {
  readonly name: string;
  readonly line: number;
  readonly args: readonly { readonly name: string | null; readonly tokens: readonly Token[] }[];
}

/**
 * Values the format has no word for stand in for a while as lines with names no script can have. An order that still holds one is refused.
 * A text begins with a quote: ' when it is the choice of an input, " otherwise.
 */
const special = (name: string): Expr => ({ line: name });
const POSITION = 'strategy.position_size';
const ENTRY = 'strategy.position_avg_price';
const NA = 'na';
const textIn = (e: Expr): string | null => ('line' in e && /^["']/.test(e.line) ? e.line.slice(1) : null);
/** The first special value in it, or null. */
function specialIn(e: Expr): string | null {
  if ('line' in e) return /^[A-Za-z_]\w*$/.test(e.line) && e.line !== NA ? null : e.line;
  for (const x of childrenOf(e)) {
    const found = specialIn(x);
    if (found !== null) return found;
  }
  return null;
}

// Yes and no that are known already are worked out, so that a settled choice does not stay in the strategy.
const both = (a: Expr | null, b: Expr): Expr => {
  if (a === null || ('yes' in a && a.yes) || ('yes' in b && !b.yes)) return b;
  return 'yes' in a || 'yes' in b ? a : { op: 'and', a, b };
};
const either = (a: Expr, b: Expr): Expr => {
  if (('yes' in a && !a.yes) || ('yes' in b && b.yes)) return b;
  return 'yes' in a || 'yes' in b ? a : { op: 'or', a, b };
};
const no = (e: Expr): Expr => ('yes' in e ? { yes: !e.yes } : { not: e });
const choose = (when: Expr, then: Expr, other: Expr): Expr => ('yes' in when ? (when.yes ? then : other) : { when, so: then, else: other });

type Side = 'long' | 'short';
const SIDES = ['long', 'short'] as const;
const ENTER = { long: 'enterLong', short: 'enterShort' } as const;
const LEAVE = { long: 'exitLong', short: 'exitShort' } as const;
/** The same condition for somebody who holds a position on this side already. */
function given(e: Expr, side: Side): Expr {
  if ('position' in e) return { yes: e.position === side };
  if ('not' in e) return no(given(e.not, side));
  if ('when' in e) return choose(given(e.when, side), given(e.so, side), given(e.else, side));
  if ('op' in e && e.op === 'and') return both(given(e.a, side), given(e.b, side));
  if ('op' in e && e.op === 'or') return either(given(e.a, side), given(e.b, side));
  return e;
}

/** When a statement is reached: under this condition, and only if these lines had been readable. */
interface Under {
  readonly path: Expr | null;
  readonly causes: readonly Problem[];
}
interface Branch {
  readonly head: Line;
  /** null: `else`, or the last case of a `switch`. */
  readonly test: (() => Expr) | null;
  readonly body: readonly Line[];
}
/** What a name stands for, or why that cannot be read. */
type Value = Expr | readonly Problem[];
type Scope = Map<string, Value>;
const isBroken = (x: Value | undefined): x is readonly Problem[] => Array.isArray(x);

class Translator {
  readonly problems: Problem[] = [];
  name: string | null = null;
  version = '';
  /** `of` is the line of the strategy the note is about: when nothing uses that line, the note is not shown. */
  private readonly notes: { readonly note: Problem; of: string | null }[] = [];
  private readonly inputs = new Map<string, string>();
  private readonly lines = new Map<string, Expr>();
  /** Where the lines and inputs above were written. */
  private readonly from = new Map<string, number>();
  /** Those that went into a length, a stop or a target as one number. */
  private readonly workedOut = new Set<string>();
  private readonly gives = new Map<string, Gives>();
  /** The statement being read. */
  private line = 0;
  private readonly fixedLines = new Map<string, bigint | boolean>();
  private readonly literals = new Map<string, 'int' | 'float' | 'bool'>();
  /** What each name means at this point of the script. */
  private scope: Scope = new Map();
  /** Names given in the block being read, with what each meant before: to a block around it, that is what it still means. */
  private locals = new Map<string, Value | undefined>();
  /** The statement after which a name keeps its value, counted at the outer level, and the one being read. */
  private readonly lastChange = new Map<string, number>();
  /** Names given more than once, so that a change can belong to another one of the same name. */
  private readonly givenAgain = new Set<string>();
  private now = 0;
  private deep = 0;
  private sometimes = 0;
  private naming = 'input';
  private readonly leftOut = new Set<number>();
  private readonly signals = new Map<'enterLong' | 'exitLong' | 'enterShort' | 'exitShort', Expr>();
  /** The ids that open each side, and where the first one stands. */
  private readonly ids = { long: new Map<string, number>(), short: new Map<string, number>() };
  private size: Settings['size'];
  private startMoney: string | undefined;
  private readonly percents = new Map<'stop' | 'target', string>();
  private readonly exits: {
    readonly line: number;
    readonly id: string | null;
    readonly path: Expr | null;
    readonly stop: Expr | null;
    readonly target: Expr | null;
  }[] = [];
  private readonly closes: { readonly line: number; readonly id: string | null; readonly path: Expr }[] = [];
  private header = false;

  constructor(private readonly source: string) {}

  run(): void {
    this.version = /^\s*\/\/\s*@version\s*=\s*(\d+)/m.exec(this.source)?.[1] ?? '';
    if (this.version !== '5' && this.version !== '6') {
      const line = this.source.split('\n').findIndex((l) => l.includes('@version')) + 1;
      this.problem(
        line || 1,
        'the first line must say //@version=5 or //@version=6; other versions are not supported',
        this.version === '' ? '' : `//@version=${this.version}`,
      );
      return;
    }
    let lines: Line[] = [];
    this.attempt(() => (lines = linesOf(this.source)));
    if (this.problems.length > 0) return;
    const names = lines.flatMap((l) => l.tokens.filter((t, i) => t.kind === 'name' && l.tokens[i + 1]?.text === '=').map((t) => t.text));
    names.forEach((n, i) => names.indexOf(n) < i && this.givenAgain.add(n));
    for (const t of lines.flatMap((l) => l.tokens)) {
      if (t.kind === 'name' && FORWARD[t.text] !== undefined) this.problem(t.line, `${t.text} is not supported: ${FORWARD[t.text]}`);
    }
    statementsOf(lines).forEach((s, i) => {
      // A function of your own cannot change a value outside itself.
      if (signAt(s.head.tokens, '=>') < 0) for (const n of changedIn(allTokens(s))) this.lastChange.set(n, i);
    });
    this.block(lines, { path: null, causes: [] }, false);
    this.closeAll();
    this.exitAll();
    const [long, short] = SIDES.map((s) => [...this.ids[s].values()][0]);
    if (long !== undefined && short !== undefined) {
      this.note(
        Math.max(long, short),
        'when it asks for long and short at the same close, the lab does nothing; TradingView does one after the other',
      );
    }
    if (!this.header) this.problem(1, 'there is no strategy(...) line; an indicator does not trade', '');
  }

  result(): FromPine {
    const { problems, name } = this;
    const inOrder = (a: Problem, b: Problem): number => (a.line ?? 0) - (b.line ?? 0);
    if (problems.length > 0) return { rules: null, settings: {}, name, problems: problems.sort(inOrder), notes: [] };
    const [stop, target] = [this.percents.get('stop'), this.percents.get('target')];
    const settings: Settings = {
      ...(this.size === undefined ? {} : { size: this.size }),
      ...(stop === undefined ? {} : { stopPercent: stop }),
      ...(target === undefined ? {} : { takeProfitPercent: target }),
    };
    const used = new Set<string>();
    for (const e of this.signals.values()) this.uses(e, used);
    const rules: Rules = {
      kind: 'rules',
      inputs: [...this.inputs].filter(([n]) => used.has(n)).map(([n, value]) => ({ name: n, value })),
      lines: [...this.lines].filter(([n]) => used.has(n)).map(([n, is]) => ({ name: n, is })),
      ...Object.fromEntries(this.signals),
    };
    for (const [what, found, most] of [
      ['settings', rules.inputs.length, MAX_INPUTS],
      ['named values', rules.lines.length, MAX_LINES],
    ] as const) {
      if (found > most)
        return {
          rules: null,
          settings: {},
          name,
          problems: [{ line: 1, text: '', why: `its orders need ${found} ${what}, and the lab takes at most ${most}` }],
          notes: [],
        };
    }
    const needed = (n: string): boolean => used.has(n) || this.workedOut.has(n);
    for (const [n, line] of this.from) if (!needed(n)) this.leftOut.add(line);
    const notes = this.notes.filter(({ of }) => of === null || needed(of)).map(({ note }) => note);
    const out = [...this.leftOut].sort((a, b) => a - b);
    const [first] = out;
    if (first !== undefined)
      notes.push({ line: first, text: this.lineText(first), why: `left out, because no order depends on it: ${linesInWords(out)}` });
    const once = notes.filter((n, i) => notes.findIndex((m) => m.line === n.line && m.why === n.why) === i);
    return {
      rules,
      settings,
      name,
      problems,
      notes: once.sort(inOrder),
      ...(this.startMoney === undefined ? {} : { startMoney: this.startMoney }),
    };
  }

  /** Every line and input it is made of, also through other lines. */
  private uses(e: Expr, into: Set<string>): void {
    const name = 'line' in e ? e.line : 'input' in e ? e.input : null;
    if (name !== null) {
      if (into.has(name)) return;
      into.add(name);
      const line = this.lines.get(name);
      if (line) this.uses(line, into);
    }
    for (const x of childrenOf(e)) this.uses(x, into);
  }

  private lineText(line: number): string {
    return (this.source.split('\n')[line - 1] ?? '').trim().slice(0, 200);
  }
  private problem(line: number, why: string, text = this.lineText(line)): void {
    if (!this.problems.some((p) => p.line === line)) this.problems.push({ line, text, why });
  }
  private causesOf(error: unknown): readonly Problem[] {
    if (!(error instanceof Refused)) throw error;
    return error.causes.length > 0 ? error.causes : [{ line: error.line, text: this.lineText(error.line), why: error.message }];
  }
  private attempt(work: () => void): void {
    try {
      work();
    } catch (error) {
      for (const p of this.causesOf(error)) this.problem(need(p.line), p.why, p.text);
    }
  }
  private note(line: number, why: string): void {
    this.notes.push({ note: { line, text: this.lineText(line), why }, of: null });
  }

  // ---- statements ----

  /** The last statement gives the value, when one is asked for. */
  private block(lines: readonly Line[], under: Under, wantsValue: boolean): Expr | null {
    const outer = this.locals;
    this.locals = new Map();
    let value: Expr | null = null;
    try {
      statementsOf(lines).forEach((s, i, all) => {
        if (this.deep === 0) this.now = i;
        if (wantsValue && i === all.length - 1) value = this.statement(s, under, true);
        else this.attempt(() => this.statement(s, under, false));
      });
    } finally {
      // A name given in here means nothing further down.
      for (const [name, before] of this.deep > 0 ? this.locals : []) {
        if (before === undefined) this.scope.delete(name);
        else this.scope.set(name, before);
      }
      this.locals = outer;
    }
    return value;
  }

  private statement(s: Statement, under: Under, wantsValue: boolean): Expr | null {
    const { tokens, line } = s.head;
    this.line = line;
    const [first, second] = [need(tokens[0]), tokens[1]];
    if (isWord(first, 'import')) throw new Refused(line, '"import" is not supported');
    if (isWord(first, 'if', 'switch')) return this.branches(this.branchesOf(s, tokens), under, wantsValue);
    const at = signAt(tokens, '=', '=>', ...CHANGES);
    const isFunction = tokens[at]?.text === '=>';
    const isLoop = isWord(first, 'for', 'while');
    if (isFunction || isLoop || (isWord(first, 'type', 'enum', 'method', 'export') && second?.kind === 'name')) {
      const why = isFunction ? 'functions of your own are not supported' : `"${first.text}" is not supported`;
      const open = tokens.findIndex((t) => t.text === '(');
      const names = isFunction ? [tokens[open - 1]?.text ?? ''] : isLoop ? changedIn(allTokens(s)) : [second?.text ?? ''];
      return this.unread(s, { names, wantsValue }, new Refused(line, why));
    }
    if (at > 0) {
      const names =
        first.text === '['
          ? tokens
              .slice(1, at - 1)
              .filter((t) => t.kind === 'name')
              .map((t) => t.text)
          : [need(tokens[at - 1]).text];
      const right = tokens.slice(at + 1);
      try {
        if (first.text === '[') this.tuple(names, s, right);
        else if (tokens[at]?.text === '=') this.define(s, { name: need(names[0]), words: tokens.slice(0, at - 1), tokens: right }, under);
        else this.change(s, { name: need(names[0]), sign: need(tokens[at]), tokens: right }, under);
      } catch (error) {
        return this.unread(s, { names: [...names, ...changedIn(allTokens(s))], wantsValue }, error);
      }
      if (wantsValue) throw new Refused(line, 'the last line of this block must be a value');
      return null;
    }
    if (wantsValue) return this.valueOf(s, tokens, under);
    // A name alone, as the last line of an `if`, does nothing.
    if (first.kind === 'name' && second === undefined && !isWord(first, 'else')) {
      this.leave(s);
      return null;
    }
    if (first.kind !== 'name' || second?.text !== '(') throw new Refused(line, 'the lab does not know this kind of line');
    if (ORDERS.test(first.text) || /^(strategy|indicator|study)(\.|$)/.test(first.text)) {
      if (s.body.length > 0) throw new Refused(line, `"${first.text}" with a block under it is not supported`);
      this.order(readCall(tokens, line), under);
    } else this.leave(s);
    return null;
  }

  /** The names it would have given cannot be read from here on. Whatever depends on them is refused with this reason. */
  private unread(s: Statement, { names, wantsValue }: { names: readonly string[]; wantsValue: boolean }, error: unknown): null {
    const causes = this.causesOf(error);
    for (const name of names) {
      if (!isBroken(this.scope.get(name))) this.scope.set(name, causes);
      // `point.x := 1` changes the point.
      if (name.includes('.')) this.scope.set(need(name.split('.')[0]), causes);
    }
    this.leave(s);
    if (wantsValue) throw error;
    return null;
  }

  private leave(s: Statement): void {
    const tokens = allTokens(s);
    const order = tokens.find((t) => t.kind === 'name' && ORDERS.test(t.text));
    if (order)
      throw new Refused(order.line, `${order.text} inside a loop, a function of your own, or a line the lab cannot read is not supported`);
    for (const t of tokens) this.leftOut.add(t.line);
  }

  /** The value to the right of `=`, which may be an `if` or a `switch` over several lines. */
  private valueOf(s: Statement, tokens: readonly Token[], under: Under): Expr {
    if (isWord(tokens[0], 'if', 'switch')) return need(this.branches(this.branchesOf(s, tokens), under, true));
    if (s.body.length > 0) throw new Refused(s.head.line, `"${tokens[0]?.text}" with a block under it is not supported`);
    return this.expression(tokens);
  }

  private newName(name: string, line: number): void {
    if (this.locals.has(name)) throw new Refused(line, `${name} is defined twice`);
    this.locals.set(name, this.scope.get(name));
    if (isPrice(name) || ['true', 'false', NA].includes(name)) {
      throw new Refused(line, `${name} is a name of Pine itself; give your own value another name`);
    }
    if (name.length > 40) throw new Refused(line, 'names of more than 40 letters are not supported');
  }

  private define(
    s: Statement,
    { name, words, tokens }: { name: string; words: readonly Token[]; tokens: readonly Token[] },
    under: Under,
  ): void {
    const { line } = s.head;
    this.newName(name, line);
    const state = words.find((t) => isWord(t, 'var', 'varip'));
    if (state) throw new Refused(line, `"${state.text}" keeps a value from candle to candle, which is not supported`);
    const noted = this.notes.length;
    const hasInput = tokens.some((t) => t.kind === 'name' && /^input(\.|$)/.test(t.text));
    const isInput = hasInput && tokens[1]?.text === '(' && signAt(tokens, ')') === tokens.length - 1;
    this.naming = isInput ? name : `${name.slice(0, 30)}_input`;
    const value = this.valueOf(s, tokens, under);
    this.naming = 'input';
    if (isInput && 'input' in value) return void this.scope.set(name, value);
    const own = this.keep(name, value, { line, noted, isNew: true });
    if (own === null || hasInput || this.lastChange.has(name) || words.some((t) => isWord(t, 'series', 'simple', 'input'))) return;
    const literal = this.isConstant(tokens) ? this.literal(value) : null;
    if (literal !== null) this.literals.set(own, words.some((t) => isWord(t, 'float')) ? 'float' : literal);
  }

  private change(s: Statement, { name, sign, tokens }: { name: string; sign: Token; tokens: readonly Token[] }, under: Under): void {
    const { line } = s.head;
    const now = this.scope.get(name);
    if (now === undefined) throw new Refused(line, `${name} is not defined above this line`);
    if (isBroken(now)) throw new Refused(line, '', now);
    if (sign.text === '%=') throw new Refused(line, 'the rest of a division (%) is not supported');
    const noted = this.notes.length;
    const value = this.valueOf(s, tokens, under);
    const op = OPERATORS.find((o) => o === sign.text[0]);
    this.keep(name, op === undefined ? value : { op, a: now, b: value }, { line, noted, isNew: false });
  }

  /**
   * Gives a name its value, as a line of the strategy whose name comes back. A value changed inside a branch waits for the branches to be
   * joined, and one the format has no word for stays only in the scope.
   */
  private keep(name: string, value: Expr, { line, noted, isNew }: { line: number; noted: number; isNew: boolean }): string | null {
    if (tooLarge([value])) throw new Refused(line, 'this is too large; give its parts names of their own');
    if (specialIn(value) !== null || (!isNew && this.deep > 0)) {
      this.scope.set(name, value);
      return null;
    }
    const gives = this.kind(value, line);
    const own = this.free(name);
    this.lines.set(own, value);
    this.gives.set(own, gives);
    this.from.set(own, line);
    const fixed = this.fixed(value);
    if (fixed !== null) this.fixedLines.set(own, fixed);
    for (const n of this.notes.slice(noted)) n.of ??= own;
    this.scope.set(name, { line: own });
    return own;
  }
  private free(name: string): string {
    const taken = (n: string): boolean => this.lines.has(n) || this.inputs.has(n);
    if (!taken(name)) return name;
    let n = 2;
    while (taken(`${name.slice(0, 36)}_${n}`)) n += 1;
    return `${name.slice(0, 36)}_${n}`;
  }

  // ---- if and switch ----

  private branchesOf(s: Statement, tokens: readonly Token[]): Branch[] {
    const test = (t: readonly Token[]) => () => this.condition(t);
    if (isWord(tokens[0], 'if')) {
      return [s, ...s.more].map(({ head, body }, i, all) => {
        const isElse = i > 0 && !isWord(head.tokens[1], 'if');
        const own = i === 0 ? tokens.slice(1) : head.tokens.slice(isElse ? 1 : 2);
        const wrong =
          body.length === 0
            ? 'nothing is indented under this line, so it is not clear what it decides'
            : isElse && (own.length > 0 || i < all.length - 1)
              ? 'the lab does not know this "else"'
              : null;
        if (wrong !== null) {
          // Never left out: the lines after it would mean something else.
          this.problem(head.line, wrong);
          throw new Refused(head.line, wrong);
        }
        return { head, body, test: isElse ? null : test(own) };
      });
    }
    const subject = tokens.slice(1);
    return statementsOf(s.body).map(({ head, body }) => {
      const at = signAt(head.tokens, '=>');
      if (at < 0) throw new Refused(head.line, 'the lab does not know this case of the "switch"');
      const own = head.tokens.slice(0, at);
      const same = (): Expr =>
        this.plain(this.compare('==', { a: this.expression(subject), b: this.expression(own) }, head.line), head.line);
      return {
        head,
        body: [...apart({ ...head, tokens: head.tokens.slice(at + 1) }), ...body],
        test: at === 0 ? null : subject.length === 0 ? test(own) : same,
      };
    });
  }

  /** Every branch runs under its own condition and under "none of those before". Values that differ after them are joined. */
  private branches(all: readonly Branch[], under: Under, wantsValue: boolean): Expr | null {
    const start = this.scope;
    const ran: { readonly when: Expr | null; readonly scope: Scope; readonly value: Expr | null }[] = [];
    const noted = this.notes.length;
    let before: Expr | null = null;
    let causes: readonly Problem[] = [];
    let sure = true;
    let done = false;
    for (const b of all) {
      let when: Expr | null = null;
      if (!done && b.test !== null) {
        try {
          when = this.lazily(!sure, b.test);
        } catch (error) {
          causes = [...causes, ...this.causesOf(error)];
          for (const t of b.head.tokens) this.leftOut.add(t.line);
        }
      }
      if (done || (when !== null && 'yes' in when && !when.yes)) {
        if (b.body.some((l) => l.tokens.some((t) => ORDERS.test(t.text))))
          this.note(b.head.line, 'this never happens with the settings as written, so its orders are left out');
        continue;
      }
      if (b.test === null || (when !== null && 'yes' in when)) [done, when] = [true, null];
      const known: boolean = when === null ? causes.length === 0 : this.fixed(when) !== null;
      sure = sure && known;
      const path = [before === null ? null : no(before), when].reduce<Expr | null>((a, x) => (x === null ? a : both(a, x)), under.path);
      this.scope = new Map(start);
      this.deep += 1;
      try {
        const value = this.lazily(!sure, () => this.block(b.body, { path, causes: [...under.causes, ...causes] }, wantsValue));
        ran.push({ when, scope: this.scope, value });
      } finally {
        this.deep -= 1;
        this.scope = start;
      }
      if (when !== null) before = before === null ? when : either(before, when);
    }

    const joined = (of: (r: (typeof ran)[number]) => Value, otherwise: Value): Value => {
      if (causes.length > 0) return causes;
      const last = done ? ran[ran.length - 1] : undefined;
      let out = last === undefined ? otherwise : of(last);
      for (const r of ran.slice(0, last === undefined ? ran.length : -1).reverse()) {
        const value = of(r);
        if (isBroken(value) || isBroken(out)) return [...(isBroken(value) ? value : []), ...(isBroken(out) ? out : [])];
        if (value !== out) out = choose(need(r.when), value, out);
      }
      return out;
    };
    const changed = new Set(ran.flatMap((r) => [...r.scope].filter(([n, v]) => start.has(n) && start.get(n) !== v).map(([n]) => n)));
    for (const name of changed) {
      const value = joined((r) => need(r.scope.get(name)), need(start.get(name)));
      if (isBroken(value)) start.set(name, value);
      else {
        try {
          this.keep(name, value, { line: all[0]?.head.line ?? 0, noted, isNew: false });
        } catch (error) {
          start.set(name, this.causesOf(error));
        }
      }
    }
    if (!wantsValue) return null;
    const value = joined((r) => need(r.value), special(NA));
    if (isBroken(value)) throw new Refused(0, '', value);
    return value;
  }

  /** TradingView does not reach this on every candle. */
  private lazily<T>(isSo: boolean, work: () => T): T {
    this.sometimes += isSo ? 1 : 0;
    try {
      return work();
    } finally {
      this.sometimes -= isSo ? 1 : 0;
    }
  }

  /** `[macd, signal, hist] = ta.macd(...)` and `[middle, upper, lower] = ta.bb(...)`, written out as averages. */
  private tuple(names: readonly string[], s: Statement, tokens: readonly Token[]): void {
    const { line } = s.head;
    if (s.body.length > 0) throw new Refused(line, 'several values from a block are not supported');
    const call = readCall(tokens, line);
    if (call.name !== 'ta.macd' && call.name !== 'ta.bb') throw new Refused(line, `several values from ${call.name} are not supported`);
    const noted = this.notes.length;
    this.remembers(call);
    const args = call.args.map((a) => {
      if (a.name !== null) throw new Refused(line, `named values in ${call.name} are not supported`);
      return this.expression(a.tokens);
    });
    const takes = call.name === 'ta.macd' ? 4 : 3;
    if (args.length !== takes || names.length !== 3) throw new Refused(line, `${call.name} takes ${takes} values and gives 3`);
    const [source, one, two] = [need(args[0]), need(args[1]), need(args[2])];
    const length = (e: Expr): Expr => this.fixedLength(e, call.name, line);
    let values: Expr[];
    if (call.name === 'ta.macd') {
      const macd: Expr = { op: '-', a: { fn: 'ema', args: [source, length(one)] }, b: { fn: 'ema', args: [source, length(two)] } };
      const signal: Expr = { fn: 'ema', args: [macd, length(need(args[3]))] };
      values = [macd, signal, { op: '-', a: macd, b: signal }];
    } else {
      const middle: Expr = { fn: 'sma', args: [source, length(one)] };
      const away: Expr = { op: '*', a: two, b: { fn: 'stdev', args: [source, length(one)] } };
      values = [middle, { op: '+', a: middle, b: away }, { op: '-', a: middle, b: away }];
    }
    names.forEach((name, i) => {
      if (name === '_') return;
      this.newName(name, line);
      this.keep(name, need(values[i]), { line, noted, isNew: true });
    });
  }

  // ---- strategy.* ----

  private order(call: Call, under: Under): void {
    const { name, line } = call;
    if (name === 'strategy') return this.head(call);
    if (name === 'indicator' || name === 'study') throw new Refused(line, 'an indicator does not trade; the lab needs strategy(...)');
    if (name === 'strategy.order')
      throw new Refused(line, 'strategy.order can add to a position, which is not supported; use strategy.entry and strategy.close');
    if (name === 'runtime.error') throw new Refused(line, 'runtime.error ends the whole script, which the lab cannot do');
    if (under.causes.length > 0) throw new Refused(line, '', under.causes);
    if (name === 'strategy.entry') return this.entry(call, under.path);
    if (name === 'strategy.close' || name === 'strategy.close_all') return this.close(call, under.path);
    if (name === 'strategy.exit') return this.exit(call, under.path);
    throw new Refused(line, `${name} is not supported`);
  }

  private head(call: Call): void {
    const { line } = call;
    if (this.header) throw new Refused(line, 'strategy(...) is there twice');
    this.header = true;
    const of = this.values(call, HEAD, HEAD);
    const [title] = of.get('title') ?? [];
    this.name = title?.kind === 'text' ? title.text.trim().slice(0, 80) || null : null;
    const text = (name: string): string | undefined =>
      of
        .get(name)
        ?.map((t) => t.text)
        .join('');
    const must = (name: string, allowed: readonly string[], why: string): void => {
      const value = text(name);
      if (value !== undefined && !allowed.includes(value)) throw new Refused(line, `${name}=${value}: ${why}`);
    };
    must('pyramiding', ['0', '1'], 'adding to a position is not supported');
    must('process_orders_on_close', ['false'], 'it trades at the same close that decided, a price nobody could still have got');
    must('calc_on_every_tick', ['false'], 'it decides before the candle has closed, which a test over candles cannot repeat');
    must('calc_on_order_fills', ['false'], 'deciding again inside a candle is not supported');
    const kind = text('default_qty_type');
    const inMoney = kind === 'strategy.percent_of_equity' || kind === 'strategy.cash';
    if (inMoney || of.has('default_qty_value')) {
      if (!inMoney)
        throw new Refused(
          line,
          'a size in coins or contracts is not supported; use strategy.cash or strategy.percent_of_equity, or leave it out',
        );
      // Pine's own default is 1.
      const [value, more] = of.get('default_qty_value') ?? [{ kind: 'number', text: '1', line } as const];
      if (value?.kind !== 'number' || more !== undefined) throw new Refused(line, 'default_qty_value must be a plain number');
      const amount = numberOf(value).replace(/\.0+$/, '');
      this.size = kind === 'strategy.cash' ? { usd: amount } : { percentOfMoney: amount };
    }
    const [capital, rest] = of.get('initial_capital') ?? [];
    // In euros, or worked out from something else, it is no amount the lab could begin with. Then it is named below as left out.
    if (capital?.kind === 'number' && rest === undefined && /^(?:currency\.(?:USD|USDT|NONE))?$/.test(text('currency') ?? '')) {
      this.startMoney = numberOf(capital);
      const no = whyNoStart(this.startMoney);
      if (no !== null) throw new Refused(line, `initial_capital=${capital.text}: ${no}`);
    }
    const ours = OURS.filter((n) => of.has(n) && !(this.startMoney !== undefined && (n === 'initial_capital' || n === 'currency')));
    if (ours.length > 0)
      this.note(
        line,
        `${ours.join(', ')}: left out. What the test begins with and every cost stand beside it, and the lab has its own way of filling orders`,
      );
  }

  private values(call: Call, allowed: readonly string[], order: readonly string[]): Map<string, readonly Token[]> {
    const out = new Map<string, readonly Token[]>();
    const where = call.name === 'strategy' ? 'strategy(...)' : call.name;
    call.args.forEach((a, i) => {
      const name = a.name ?? order[i];
      if (name === undefined) throw new Refused(call.line, `${where} has too many values without a name`);
      if (!allowed.includes(name))
        throw new Refused(call.line, `${name} in ${where} is not supported${WHY[name] === undefined ? '' : `: ${WHY[name]}`}`);
      if (out.has(name)) throw new Refused(call.line, `${name} is given twice in ${where}`);
      out.set(name, a.tokens);
    });
    return out;
  }

  /** Everything that must be true for this order. Only version 5 has `when`. */
  private path(call: Call, path: Expr | null, when: readonly Token[] | undefined): Expr {
    if (when !== undefined && this.version !== '5')
      throw new Refused(call.line, `version 6 has no "when" in ${call.name}; put it under an "if"`);
    const all = when === undefined ? (path ?? { yes: true }) : both(path, this.condition(when));
    if (tooLarge([all])) throw new Refused(call.line, 'all the conditions together are too large');
    return all;
  }

  private entry(call: Call, under: Expr | null): void {
    const v = this.values(
      call,
      ['id', 'direction', 'when', 'comment', 'alert_message', 'disable_alert'],
      ['id', 'direction', 'qty', 'limit', 'stop', 'oca_name', 'oca_type'],
    );
    const direction = (v.get('direction') ?? []).map((t) => t.text).join('');
    const side = direction === 'strategy.long' ? 'long' : direction === 'strategy.short' ? 'short' : null;
    if (side === null) throw new Refused(call.line, 'the direction must be strategy.long or strategy.short');
    const id = this.idOf(call, v.get('id'));
    if (!this.ids[side].has(id)) this.ids[side].set(id, call.line);
    this.signal(ENTER[side], this.path(call, under, v.get('when')), call.line);
  }

  private idOf(call: Call, tokens: readonly Token[] | undefined): string {
    const text = tokens === undefined ? null : textIn(this.expression(tokens));
    if (text === null) throw new Refused(call.line, `the id in ${call.name} must be a fixed text`);
    return text;
  }

  private close(call: Call, under: Expr | null): void {
    const all = call.name === 'strategy.close_all';
    const allowed = ['when', 'comment', 'alert_message', 'immediately', 'disable_alert'];
    const v = this.values(call, all ? allowed : ['id', ...allowed], all ? ['comment', 'alert_message'] : ['id', 'comment']);
    // In early version 5 this place was `when`, later it is the comment. Only a text is safe to read.
    const comment = call.args[all ? 0 : 1];
    if (comment?.name === null && textIn(this.expression(comment.tokens)) === null) {
      throw new Refused(
        call.line,
        `the ${all ? 'first' : 'second'} value of ${call.name} is its comment, not a condition; put the condition in an "if"`,
      );
    }
    if ((v.get('immediately') ?? []).some((t) => t.text !== 'false'))
      throw new Refused(call.line, 'closing at the same close that decided is not supported');
    this.closes.push({ line: call.line, id: all ? null : this.idOf(call, v.get('id')), path: this.path(call, under, v.get('when')) });
  }

  /** Which of the ids that open this side a close or an exit works on. */
  private idsOf(id: string | null, side: Side): string[] {
    return [...this.ids[side].keys()].filter((x) => id === null || x === id);
  }
  private isUnknown(line: number, id: string | null): boolean {
    if (id === null || SIDES.some((s) => this.ids[s].has(id))) return false;
    this.note(line, `nothing opens a position with the id "${id}", so this does nothing, as in TradingView`);
    return true;
  }

  private closeAll(): void {
    for (const side of SIDES) {
      const groups = new Map<string, { line: number; path: Expr; ids: Set<string> }>();
      for (const c of this.closes) {
        const ids = this.isUnknown(c.line, c.id) ? [] : this.idsOf(c.id, side);
        const path = given(c.path, side);
        if (ids.length === 0 || ('yes' in path && !path.yes)) continue;
        const key = JSON.stringify(path);
        const group = groups.get(key) ?? { line: c.line, path, ids: new Set() };
        groups.set(key, group);
        for (const id of ids) group.ids.add(id);
      }
      for (const { line, path, ids } of groups.values()) {
        this.attempt(() => {
          const other = [...this.ids[side].keys()].find((id) => !ids.has(id));
          if (other !== undefined) {
            throw new Refused(
              line,
              `this closes only what "${[...ids][0]}" opened, and "${other}" opens ${side} positions too. The lab does not tell them apart; use strategy.close_all, or one id for each side`,
            );
          }
          this.signal(LEAVE[side], path, line);
        });
      }
    }
  }

  private exit(call: Call, under: Expr | null): void {
    const { line } = call;
    const v = this.values(
      call,
      ['id', 'from_entry', 'stop', 'limit', 'comment', 'alert_message', 'comment_loss', 'comment_profit', 'disable_alert'],
      EXIT,
    );
    const price = (name: string): Expr | null => {
      const tokens = v.get(name);
      return tokens === undefined ? null : this.expression(tokens);
    };
    const [stop, target] = [price('stop'), price('limit')];
    if (stop === null && target === null) throw new Refused(line, 'strategy.exit needs stop= or limit=');
    this.exits.push({ line, id: v.has('from_entry') ? this.idOf(call, v.get('from_entry')) : null, path: under, stop, target });
  }

  /** Only stops and targets that are a fixed share of the entry price, because that is what the runner can guard. One of each, for all it opens. */
  private exitAll(): void {
    const levels = new Map<string, { stop: string | null; target: string | null }>();
    for (const x of this.exits) {
      this.attempt(() => {
        if (this.isUnknown(x.line, x.id)) return;
        const set: { stop: string | null; target: string | null }[] = [];
        for (const side of SIDES) {
          const applies = x.path === null ? true : this.fixed(given(x.path, side));
          for (const id of this.idsOf(x.id, side)) {
            if (applies === null)
              throw new Refused(x.line, 'strategy.exit under a condition is not supported; its stop and target must always be there');
            if (!applies) {
              // Asked for before the entry has filled. With a share of the entry price that does nothing; any other price would work.
              for (const [price, name] of [
                [x.stop, 'stop'],
                [x.target, 'limit'],
              ] as const)
                if (price !== null) this.shareOf(price, side, { name, line: x.line });
              continue;
            }
            if (levels.has(`${side} ${id}`)) {
              throw new Refused(
                x.line,
                'this is a second strategy.exit for the same position. TradingView gives the whole position to the first one; put stop and limit in one',
              );
            }
            const level = {
              stop: this.away(x.stop, side, { which: 'stop', line: x.line }),
              target: this.away(x.target, side, { which: 'target', line: x.line }),
            };
            set.push(level);
            levels.set(`${side} ${id}`, level);
          }
        }
        const late = [
          set.some((l) => l.stop !== null) && 'the stop is there from the entry on, in TradingView only from the first close after it',
          set.some((l) => l.target !== null) && 'the target is checked when a candle closes, not inside it as TradingView does',
        ];
        this.note(x.line, late.filter(Boolean).join('; ') || 'with the settings as written this sets no stop and no target');
      });
    }
    const [first] = levels;
    if (first === undefined) return;
    const all = SIDES.flatMap((side) => [...this.ids[side].keys()].map((id) => `${side} ${id}`));
    for (const which of ['stop', 'target'] as const) {
      const percent = first[1][which];
      const other = all.find((key) => (levels.get(key)?.[which] ?? null) !== percent);
      if (other === undefined) {
        if (percent !== null) this.percents.set(which, percent);
        continue;
      }
      const says = (p: string | null | undefined): string => (p ? `${p}%` : 'none');
      this.problem(
        this.exits[0]?.line ?? 0,
        `the lab has one ${which} for all positions, and here "${first[0]}" has ${says(percent)} and "${other}" has ${says(levels.get(other)?.[which])}. Give every side a strategy.exit with the same share`,
      );
    }
  }

  /** What the price is as a share of the entry price, 100% being the entry itself, or null when there is none. */
  private shareOf(price: Expr, side: Side, { name, line }: { name: string; line: number }): bigint | null {
    this.uses(price, this.workedOut);
    let e = given(price, side);
    while ('when' in e) {
      const picked = this.fixed(e.when);
      if (picked === null) break;
      e = picked === true ? e.so : e.else;
    }
    if ('line' in e && e.line === NA) return null;
    const shape = `${name}: it must be a fixed share of strategy.position_avg_price, as strategy.position_avg_price * (1 - 0.02)`;
    // As `plain + share * entry price`: that is how a distance in dollars is told from a share.
    const work = (x: Expr): readonly [bigint, bigint] => {
      if ('line' in x && x.line === ENTRY) return [0n, whole(1)];
      const value = this.fixed(x);
      if (typeof value === 'bigint') return [value, 0n];
      if ('neg' in x) {
        const [a, s] = work(x.neg);
        return [-a, -s];
      }
      if ('op' in x) {
        const [[a, s], [b, t]] = [work(x.a), work(x.b)];
        if (x.op === '+') return [a + b, s + t];
        if (x.op === '-') return [a - b, s - t];
        if (x.op === '*' && (s === 0n || t === 0n)) return [times(a, b), times(a, t) + times(s, b)];
        if (x.op === '/' && t === 0n && b !== 0n) return [need(over(a, b)), need(over(s, b))];
      }
      throw new Refused(line, shape);
    };
    const [plain, share] = work(e);
    if (plain !== 0n || share <= 0n) throw new Refused(line, shape);
    return share * 100n;
  }

  /** How many percent from the entry this price is, or null when there is none. */
  private away(price: Expr | null, side: Side, { which, line }: { which: 'stop' | 'target'; line: number }): string | null {
    const name = which === 'stop' ? 'stop' : 'limit';
    const at = price === null ? null : this.shareOf(price, side, { name, line });
    if (at === null) return null;
    const away = at - whole(100);
    if (away === 0n)
      throw new Refused(line, `${name}: this works out as the entry price itself. In version 5, 5 / 100 is 0; write 5.0 / 100`);
    if (away < 0n !== ((side === 'long') === (which === 'stop'))) {
      throw new Refused(
        line,
        `${name}: this price is on the ${which === 'stop' ? 'winning' : 'losing'} side of a ${side} position. Give long and short entries their own strategy.exit`,
      );
    }
    // Eight digits are what the format carries.
    return formatAmount(((away < 0n ? -away : away) / 10n ** 10n) * 10n ** 10n);
  }

  private signal(which: 'enterLong' | 'exitLong' | 'enterShort' | 'exitShort', condition: Expr, line: number): void {
    const known = this.signals.get(which);
    const all: Expr = known === undefined ? condition : { op: 'or', a: known, b: condition };
    if (tooLarge([all])) throw new Refused(line, 'all the conditions together are too large');
    this.signals.set(which, all);
  }

  // ---- expressions ----

  private expression(tokens: readonly Token[]): Expr {
    try {
      return new Expression(tokens, this).whole();
    } catch (error) {
      // Every line it needs and cannot have, not only the first.
      const causes = [...this.causesOf(error)];
      for (const t of tokens) {
        const known = t.kind === 'name' ? this.scope.get(t.text) : undefined;
        if (isBroken(known)) causes.push(...known.filter((p) => !causes.some((c) => c.line === p.line)));
      }
      throw new Refused(causes[0]?.line ?? 0, '', causes);
    }
  }

  private condition(tokens: readonly Token[]): Expr {
    const line = tokens[0]?.line ?? 0;
    const e = this.plain(this.expression(tokens), line);
    if (this.kind(e, line) !== 'yes or no')
      throw new Refused(line, 'a condition must be a yes or no; write "> 0" or what else you mean by this number');
    return e;
  }
  private kind(e: Expr, line: number): Gives {
    try {
      return kindOf(e, this.inputs, this.gives);
    } catch (error) {
      if (error instanceof Wrong) throw new Refused(line, error.message);
      throw error;
    }
  }
  /** For what goes into the strategy: nothing the format has no word for. */
  private plain(e: Expr, line: number): Expr {
    if (tooLarge([e])) throw new Refused(line, 'this is too large; give its parts names of their own');
    const left = specialIn(e);
    if (left === null) return e;
    if (left === POSITION) throw new Refused(line, 'strategy.position_size is supported only in a comparison with 0');
    if (left === ENTRY) throw new Refused(line, 'strategy.position_avg_price is supported only inside strategy.exit');
    throw new Refused(line, left === NA ? 'na is not supported' : 'a text is supported only in a comparison with another text');
  }

  /** What it works out to when no price is in it. */
  private fixed(e: Expr): bigint | boolean | null {
    if ('num' in e) return parseAmount(e.num);
    if ('yes' in e) return e.yes;
    if ('input' in e) return parseAmount(need(this.inputs.get(e.input)));
    if ('line' in e) return this.fixedLines.get(e.line) ?? null;
    if ('when' in e) {
      const when = this.fixed(e.when);
      return when === null ? null : this.fixed(when === true ? e.so : e.else);
    }
    if (!isSum(e)) return null;
    const [a = null, b = a] = childrenOf(e).map((x) => this.fixed(x));
    if (a === null || b === null) return null;
    if ('op' in e) {
      try {
        return calculate(e.op, a, b);
      } catch (error) {
        if (error instanceof TooBig) throw new Refused(this.line, error.message);
        throw error;
      }
    }
    if ('not' in e) return a !== true;
    if (typeof a !== 'bigint' || typeof b !== 'bigint') return null;
    if ('neg' in e) return -a;
    if ('fn' in e && e.fn === 'abs') return a < 0n ? -a : a;
    return ('fn' in e && e.fn === 'max') === a > b ? a : b;
  }

  /** The kind of a constant that is written in the text itself, which an input is not. */
  private literal(e: Expr): 'int' | 'float' | 'bool' | null {
    if ('num' in e) return e.num.includes('.') ? 'float' : 'int';
    if ('yes' in e) return 'bool';
    if ('line' in e) return this.literals.get(e.line) ?? null;
    if (!isSum(e) && !('when' in e)) return null;
    const kinds = childrenOf(e).map((x) => this.literal(x));
    if (kinds.length === 0 || kinds.includes(null)) return null;
    if ('not' in e || ('op' in e && !['+', '-', '*', '/'].includes(e.op))) return 'bool';
    return kinds.includes('float') ? 'float' : kinds.includes('int') ? 'int' : 'bool';
  }

  /** Written in the text all the way: no price, no input, also not one that settled a choice, and no name that changes. */
  private isConstant(tokens: readonly Token[]): boolean {
    return tokens.every(({ kind, text }) => {
      if (kind !== 'name' || /^(true|false|not|and|or|math\.(max|min|abs))$/.test(text)) return true;
      const known = this.scope.get(text);
      return known !== undefined && !isBroken(known) && 'line' in known && (this.literals.has(known.line) || known.line.startsWith('"'));
    });
  }

  /** In version 5 a constant whole number divided by another loses its rest. An input is no constant there, and version 6 keeps the rest. */
  divide({ a, b }: Two, line: number, written: readonly Token[]): Expr {
    const isWhole = (known: Value | undefined): boolean =>
      known !== undefined && !isBroken(known) && 'line' in known && this.literal(this.lines.get(known.line) ?? known) === 'int';
    const twice = written.find((t) => this.givenAgain.has(t.text) && this.lastChange.has(t.text) && isWhole(this.scope.get(t.text)));
    if (this.version === '5' && twice)
      throw new Refused(
        line,
        `${twice.text} is the name of two values, and version 5 divides one that changes differently. Give them two names`,
      );
    if (this.version !== '5' || !this.isConstant(written) || this.literal(a) !== 'int' || this.literal(b) !== 'int')
      return { op: '/', a, b };
    const [x, y] = [this.fixed(a), this.fixed(b)];
    if (typeof x !== 'bigint' || typeof y !== 'bigint') return { op: '/', a, b };
    if (y === 0n) throw new Refused(line, 'this divides by 0');
    if (x % y !== 0n)
      this.note(
        line,
        `in version 5 a whole number divided by a whole number loses its rest, so this is ${x / y}; write 5.0 for 5 to keep it`,
      );
    return { num: String(x / y) };
  }

  compare(op: Operator, { a, b }: Two, line: number): Expr {
    const [x, y] = [textIn(a), textIn(b)];
    if (x !== null || y !== null) {
      if (x === null || y === null || (op !== '==' && op !== '!='))
        throw new Refused(line, 'a text can only be compared with another text');
      for (const e of [a, b])
        if ('line' in e && e.line.startsWith("'"))
          this.note(line, `the option "${textIn(e)}" is used, as written; to try another one, change it in the text`);
      return { yes: (x === y) === (op === '==') };
    }
    const size = (e: Expr): number | null =>
      'line' in e && e.line === POSITION ? 0 : 'of' in e && 'line' in e.of && e.of.line === POSITION ? e.ago : null;
    const isLeft = size(a) !== null;
    const ago = isLeft ? size(a) : size(b);
    if (ago === null) return { op, a, b };
    if (this.fixed(isLeft ? b : a) !== 0n) throw new Refused(line, 'strategy.position_size is supported only in a comparison with 0');
    const sign = isLeft ? op : op.startsWith('<') ? op.replace('<', '>') : op.replace('>', '<');
    const holds: Expr = { position: sign === '>' || sign === '<=' ? 'long' : sign === '<' || sign === '>=' ? 'short' : 'flat' };
    const is: Expr = sign === '<=' || sign === '>=' || sign === '!=' ? { not: holds } : holds;
    return ago === 0 ? is : { of: is, ago };
  }

  /** A function that remembers candles needs a finished value on every one of them. */
  private remembers(call: Call): void {
    this.finished(
      call.args.flatMap((a) => a.tokens),
      call.line,
    );
    if (this.sometimes > 0) {
      this.note(
        call.line,
        `TradingView reaches this ${call.name} only on some candles, and it then remembers only those; the lab works it out on every candle. To get the same in both, give it a line of its own above`,
      );
    }
  }
  private finished(tokens: readonly Token[], line: number): void {
    const early = tokens.find((t) => t.kind === 'name' && (this.lastChange.get(t.text) ?? -1) >= this.now);
    if (early)
      throw new Refused(
        line,
        `this looks back at ${early.text}, which still changes later, so it keeps a value from candle to candle. That is not supported`,
      );
  }

  /** `value[n]` */
  earlier(e: Expr, { of, ago }: { of: readonly Token[]; ago: readonly Token[] }, line: number): Expr {
    this.finished(of, line);
    if (this.sometimes > 0 && (of.length > 1 || (this.deep > 0 && this.locals.has(of[0]?.text ?? '')))) {
      this.note(line, 'TradingView reaches this [ ] only on some candles, and it then counts only those; the lab counts every candle');
    }
    const n = this.expression(ago);
    this.uses(n, this.workedOut);
    const by = this.fixed(n);
    if (typeof by === 'bigint' && by < 0n) throw new Refused(line, 'a negative number in [ ] is a price from the future');
    if (typeof by !== 'bigint' || by % whole(1) !== 0n || by > whole(MAX_LENGTH))
      throw new Refused(line, `[ ] takes a fixed whole number from 0 to ${MAX_LENGTH}`);
    if (!('num' in n)) this.note(line, `the number in [ ] is worked out once: ${by / whole(1)}`);
    return { of: e, ago: Number(by / whole(1)) };
  }

  /** What stands behind `?`, and in version 6 behind `and` and `or`, is reached only when what stands before it says so. */
  after<T>(first: Expr, work: () => T, isJoin: boolean): T {
    return this.lazily((!isJoin || this.version === '6') && this.fixed(first) === null, work);
  }

  nameValue({ text, line }: Token): Expr {
    const known = this.scope.get(text);
    if (isBroken(known)) throw new Refused(line, '', known);
    if (known !== undefined) return known;
    if (text === 'true' || text === 'false') return { yes: text === 'true' };
    if (isPrice(text)) return { price: text };
    if (text === POSITION || text === ENTRY || text === NA) return special(text);
    if (text === 'ta.tr') return TRUE_RANGE;
    if (text.startsWith('strategy.')) throw new Refused(line, `${text} is not supported here`);
    if (DRAWS.test(text)) throw new Refused(line, `${text} is only for drawing`);
    throw new Refused(line, `${text} is not supported, or is not defined above this line`);
  }

  callValue(call: Call): Expr {
    const { name, line } = call;
    const own = this.scope.get(name);
    if (isBroken(own)) throw new Refused(line, '', own);
    if (/^input(\.|$)/.test(name)) return this.input(call);
    if (DRAWS.test(name)) throw new Refused(line, `${name} is only for drawing`);
    const fn = TA[name];
    if (fn === undefined && !['ta.cross', 'ta.tr', 'ta.stoch'].includes(name)) throw new Refused(line, `${name} is not supported`);
    if (name.startsWith('ta.') && name !== 'ta.tr') this.remembers(call);
    const args = call.args.map((a) => {
      if (a.name !== null)
        throw new Refused(line, `naming a value (${a.name} = ...) is not supported in ${name}; give the values in their usual order`);
      return this.expression(a.tokens);
    });
    if (tooLarge(args)) throw new Refused(line, 'this is too large; give its parts names of their own');
    const takesExactly = (n: number): void => {
      if (args.length !== n) throw new Refused(line, `${name} takes ${n} values here, not ${args.length}`);
    };
    if (name === 'ta.cross') {
      takesExactly(2);
      return { op: 'or', a: { fn: 'crossover', args }, b: { fn: 'crossunder', args } };
    }
    if (name === 'ta.tr') {
      takesExactly(1);
      const first = this.fixed(need(args[0]));
      if (typeof first !== 'boolean') throw new Refused(line, 'ta.tr takes true or false');
      // Averaged over one candle it is itself, and that average begins with high - low.
      return first ? { fn: 'atr', args: [{ num: '1' }] } : TRUE_RANGE;
    }
    if (name === 'ta.stoch') {
      takesExactly(4);
      const [source, high, low] = [need(args[0]), need(args[1]), need(args[2])];
      const length = this.fixedLength(need(args[3]), name, line);
      const bottom: Expr = { fn: 'lowest', args: [low, length] };
      this.note(line, 'when the highest and the lowest are the same, ta.stoch is not known here, and every comparison with it is a no');
      return {
        op: '/',
        a: { op: '*', a: { num: '100' }, b: { op: '-', a: source, b: bottom } },
        b: { op: '-', a: { fn: 'highest', args: [high, length] }, b: bottom },
      };
    }
    if (fn === undefined) throw new Refused(line, `${name} is not supported`);
    const takes = FUNCTIONS[fn];
    // Pine lets the series be left out in a few of them.
    if (args.length === 1 && (fn === 'highest' || fn === 'lowest')) args.unshift({ price: fn === 'highest' ? 'high' : 'low' });
    if (args.length === 1 && fn === 'change') args.push({ num: '1' });
    if ((fn === 'max' || fn === 'min') && args.length > 2) return args.reduce((a, b) => ({ fn, args: [a, b] }));
    takesExactly(takes.length);
    const at = lengthPlace(fn);
    if (at >= 0) args[at] = this.fixedLength(need(args[at]), name, line);
    return { fn, args };
  }

  /** Its default is the value. A number stays a setting of the strategy, so that the read-back names it. */
  private input(call: Call): Expr {
    const { name: kind, line } = call;
    const first = call.args.find((a) => a.name === 'defval') ?? call.args.find((a) => a.name === null);
    if (first === undefined) throw new Refused(line, 'this input has no default value');
    if (!/^input(\.(int|float|bool|source|price|string))?$/.test(kind)) throw new Refused(line, `${kind} is not supported`);
    const value = this.expression(first.tokens);
    const text = textIn(value);
    if (text !== null) return special(`'${text}`);
    if ('yes' in value || 'price' in value || kind === 'input.source') return value;
    const number = this.fixed(value);
    if (typeof number !== 'bigint') throw new Refused(line, 'the default of an input must be a plain number');
    const name = this.free(this.naming);
    this.inputs.set(name, 'num' in value ? value.num : formatAmount(number));
    this.from.set(name, line);
    return { input: name };
  }

  /** A length may be written as a small sum of inputs and numbers. The format wants it worked out. */
  private fixedLength(e: Expr, name: string, line: number): Expr {
    if ('num' in e || 'input' in e) return e;
    this.uses(e, this.workedOut);
    const value = this.fixed(e);
    if (typeof value !== 'bigint') throw new Refused(line, `the length in ${name} must be a fixed number`);
    const n = formatAmount(value);
    if (!/^\d+$/.test(n) || Number(n) < 1 || Number(n) > MAX_LENGTH)
      throw new Refused(line, `the length in ${name} works out as ${n}; it must be a whole number from 1 to ${MAX_LENGTH}`);
    this.note(line, `the length in ${name} is worked out once: ${n}`);
    return { num: n };
  }
}

/** Made of its parts alone, without any price or memory of its own. */
const isSum = (e: Expr): boolean => 'op' in e || 'neg' in e || 'not' in e || ('fn' in e && ['max', 'min', 'abs'].includes(e.fn));

const LAST_CLOSE: Expr = { of: { price: 'close' }, ago: 1 };
const fromLastClose = (price: PriceSeries): Expr => ({ fn: 'abs', args: [{ op: '-', a: { price }, b: LAST_CLOSE }] });
/** Not known on the first candle, as in Pine. */
const TRUE_RANGE: Expr = {
  fn: 'max',
  args: [
    { op: '-', a: { price: 'high' }, b: { price: 'low' } },
    { fn: 'max', args: [fromLastClose('high'), fromLastClose('low')] },
  ],
};

/** "lines 3, 7 to 12 and 20" */
function linesInWords(lines: readonly number[]): string {
  const parts: [number, number][] = [];
  for (const n of lines) {
    const last = parts[parts.length - 1];
    if (last !== undefined && last[1] === n - 1) last[1] = n;
    else parts.push([n, n]);
  }
  const words = parts.map(([a, b]) => (a === b ? `${a}` : `${a} to ${b}`));
  return `${lines.length === 1 ? 'line' : 'lines'} ${words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`}`;
}

/** Splits `name(a, b, c = d)` into its parts. */
function readCall(tokens: readonly Token[], line: number): Call {
  const [head, open] = tokens;
  if (head?.kind !== 'name' || open?.text !== '(') throw new Refused(line, 'the lab does not know this kind of line');
  const args: { name: string | null; tokens: Token[] }[] = [];
  let depth = 0;
  let part: Token[] = [];
  let closed = -1;
  const push = (): void => {
    if (part.length === 0) return;
    const named = part[0]?.kind === 'name' && part[1]?.text === '=';
    args.push(named ? { name: need(part[0]).text, tokens: part.slice(2) } : { name: null, tokens: part });
    part = [];
  };
  for (let i = 1; i < tokens.length; i += 1) {
    const t = need(tokens[i]);
    if (t.kind === 'sign' && (t.text === '(' || t.text === '[')) {
      depth += 1;
      if (depth === 1) continue;
    }
    if (t.kind === 'sign' && (t.text === ')' || t.text === ']')) {
      depth -= 1;
      if (depth === 0) {
        closed = i;
        break;
      }
    }
    if (depth === 1 && t.kind === 'sign' && t.text === ',') push();
    else part.push(t);
  }
  if (closed < 0) throw new Refused(line, 'a bracket is not closed');
  if (closed !== tokens.length - 1) throw new Refused(line, `the lab does not know what follows ${head.text}(...)`);
  push();
  return { name: head.text, line, args };
}

const LEVELS: readonly (readonly Operator[])[] = [['or'], ['and'], ['==', '!='], ['<', '>', '<=', '>='], ['+', '-'], ['*', '/']];

/** Pine's order of operations: `?:`, or, and, equality, comparison, plus, times, minus and not, then `[n]`. */
class Expression {
  private at = 0;
  constructor(
    private readonly tokens: readonly Token[],
    private readonly script: Translator,
  ) {}

  private get line(): number {
    return (this.tokens[this.at] ?? this.tokens[this.tokens.length - 1])?.line ?? 0;
  }
  private is(text: string): boolean {
    const t = this.tokens[this.at];
    return t !== undefined && t.kind !== 'text' && t.text === text;
  }
  private take(text: string): boolean {
    if (!this.is(text)) return false;
    this.at += 1;
    return true;
  }
  private need(text: string): void {
    if (!this.take(text)) throw new Refused(this.line, `"${text}" is missing`);
  }

  whole(): Expr {
    if (this.tokens.length === 0) throw new Refused(this.line, 'a value is missing');
    const e = this.choice();
    if (this.at < this.tokens.length) throw new Refused(this.line, `the lab does not expect "${this.tokens[this.at]?.text}" here`);
    return e;
  }

  /** Steps over a part, up to the end of its brackets or to one of these words outside them. */
  private skip(...until: string[]): void {
    let depth = 0;
    let choices = 0;
    for (; this.at < this.tokens.length; this.at += 1) {
      const t = need(this.tokens[this.at]);
      if (t.kind === 'text') continue;
      if (depth === 0 && choices === 0 && until.includes(t.text)) return;
      if (t.text === '(' || t.text === '[') depth += 1;
      if (t.text === ')' || t.text === ']') {
        if (depth === 0) return;
        depth -= 1;
      }
      if (depth === 0 && t.text === '?') choices += 1;
      if (depth === 0 && t.text === ':') choices -= 1;
    }
  }

  private choice(): Expr {
    const when = this.level(0);
    if (!this.take('?')) return when;
    if ('yes' in when) {
      // Settled already: the other value never counts, whatever it is.
      if (!when.yes) {
        this.skip(':');
        this.need(':');
        return this.choice();
      }
      const then = this.choice();
      this.need(':');
      this.skip(':');
      return then;
    }
    const then = this.script.after(when, () => this.choice(), false);
    this.need(':');
    return { when, so: then, else: this.script.after(when, () => this.choice(), false) };
  }

  private level(n: number): Expr {
    const signs = LEVELS[n];
    if (signs === undefined) return this.unary();
    const from = this.at;
    let left = this.level(n + 1);
    for (;;) {
      if (this.is('%')) throw new Refused(this.line, 'the rest of a division (%) is not supported');
      const op = signs.find((s) => this.is(s));
      if (op === undefined) return left;
      const { line } = this;
      this.at += 1;
      if ((op === 'and' || op === 'or') && 'yes' in left && left.yes === (op === 'or')) {
        this.skip('or', '?', ':', ...(op === 'and' ? ['and'] : []));
        continue;
      }
      const a = left;
      const b = op === 'and' || op === 'or' ? this.script.after(a, () => this.level(n + 1), true) : this.level(n + 1);
      if (op === 'and') left = both(a, b);
      else if (op === 'or') left = either(a, b);
      else if (op === '/') left = this.script.divide({ a, b }, line, this.tokens.slice(from, this.at));
      else left = ['+', '-', '*'].includes(op) ? { op, a, b } : this.script.compare(op, { a, b }, line);
    }
  }

  private unary(): Expr {
    if (this.take('not')) return no(this.unary());
    if (this.take('+')) return this.unary();
    if (this.take('-')) {
      const inner = this.unary();
      return 'num' in inner && !inner.num.startsWith('-') ? { num: `-${inner.num}` } : { neg: inner };
    }
    return this.postfix();
  }

  private postfix(): Expr {
    const from = this.at;
    let e = this.atom();
    while (this.is('[')) {
      const { line, at } = this;
      this.at += 1;
      this.skip();
      const ago = this.tokens.slice(at + 1, this.at);
      this.need(']');
      e = this.script.earlier(e, { of: this.tokens.slice(from, at), ago }, line);
    }
    return e;
  }

  private atom(): Expr {
    const t = this.tokens[this.at];
    if (t === undefined) throw new Refused(this.line, 'a value is missing');
    if (this.take('(')) {
      const e = this.choice();
      this.need(')');
      return e;
    }
    if (t.kind === 'sign') throw new Refused(t.line, `the lab does not expect "${t.text}" here`);
    if (t.kind === 'colour') throw new Refused(t.line, `${t.text} is only for drawing`);
    this.at += 1;
    if (t.kind === 'number') return { num: numberOf(t) };
    if (t.kind === 'text') return special(`"${t.text}`);
    if (!this.is('(')) return this.script.nameValue(t);
    const from = this.at - 1;
    this.at += 1;
    this.skip();
    this.need(')');
    return this.script.callValue(readCall(this.tokens.slice(from, this.at), t.line));
  }
}

export function readPine(source: string): FromPine {
  const translator = new Translator(source);
  translator.run();
  return translator.result();
}
