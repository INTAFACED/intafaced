export type PatternProblem = 'syntax' | 'unsupported' | 'too_large';

export class PatternError extends Error {
  constructor(
    message: string,
    readonly problem: PatternProblem,
  ) {
    super(message);
    this.name = 'PatternError';
  }
}

export const MAX_NFA_STATES = 2_000;

const MAX_REPEAT = 1_000;

const OP_CHAR = 0;
const OP_SPLIT = 1;
const OP_JMP = 2;
const OP_ASSERT_START = 3;
const OP_ASSERT_END = 4;
const OP_MATCH = 5;

interface CharSet {
  readonly negated: boolean;
  readonly ranges: readonly number[];
}

interface Inst {
  readonly op: number;
  readonly set?: CharSet;
  x: number;
  y: number;
}

function inSet(set: CharSet, cp: number): boolean {
  const r = set.ranges;
  let hit = false;
  for (let i = 0; i < r.length; i += 2) {
    if (cp >= r[i]! && cp <= r[i + 1]!) {
      hit = true;
      break;
    }
  }
  return set.negated ? !hit : hit;
}

const DIGIT: readonly number[] = [0x30, 0x39];
const WORD: readonly number[] = [0x30, 0x39, 0x41, 0x5a, 0x5f, 0x5f, 0x61, 0x7a];
const SPACE: readonly number[] = [
  0x09, 0x0d, 0x20, 0x20, 0xa0, 0xa0, 0x1680, 0x1680, 0x2000, 0x200a, 0x2028, 0x2029, 0x202f, 0x202f, 0x205f, 0x205f, 0x3000, 0x3000,
  0xfeff, 0xfeff,
];
const DOT_EXCLUDED: readonly number[] = [0x0a, 0x0a, 0x0d, 0x0d, 0x2028, 0x2029];

const SYNTAX_ESCAPABLE = new Set('^$\\.*+?()[]{}|/-'.split('').map((c) => c.codePointAt(0)!));

type Node =
  | { readonly t: 'empty' }
  | { readonly t: 'char'; readonly set: CharSet }
  | { readonly t: 'assert'; readonly at: 'start' | 'end' }
  | { readonly t: 'concat'; readonly parts: readonly Node[] }
  | { readonly t: 'alt'; readonly options: readonly Node[] }
  | { readonly t: 'repeat'; readonly node: Node; readonly min: number; readonly max: number | null };

class Parser {
  private readonly cp: number[];
  private i = 0;

  constructor(source: string) {
    this.cp = Array.from(source, (c) => c.codePointAt(0)!);
  }

  parse(): Node {
    const node = this.alternation();
    if (this.i < this.cp.length) throw new PatternError('an unbalanced ")"', 'syntax');
    return node;
  }

  private alternation(): Node {
    const options: Node[] = [this.concat()];
    while (this.peek() === CP_PIPE) {
      this.i++;
      options.push(this.concat());
    }
    return options.length === 1 ? options[0]! : { t: 'alt', options };
  }

  private concat(): Node {
    const parts: Node[] = [];
    while (this.i < this.cp.length && this.peek() !== CP_PIPE && this.peek() !== CP_RPAREN) {
      parts.push(this.quantified());
    }
    if (parts.length === 0) return { t: 'empty' };
    return parts.length === 1 ? parts[0]! : { t: 'concat', parts };
  }

  private quantified(): Node {
    const atom = this.atom();
    let node = atom.node;

    const quantifiedAssertion = !atom.fromGroup && node.t === 'assert';

    const c = this.peek();

    if (c === CP_STAR || c === CP_PLUS || c === CP_QUESTION) {
      if (quantifiedAssertion) throw new PatternError('a quantifier applied to "^" or "$"', 'syntax');
      this.i++;
      this.lazySuffix();
      node =
        c === CP_STAR
          ? { t: 'repeat', node, min: 0, max: null }
          : c === CP_PLUS
            ? { t: 'repeat', node, min: 1, max: null }
            : { t: 'repeat', node, min: 0, max: 1 };
    } else if (c === CP_LBRACE) {
      const bounds = this.tryBraceQuantifier();
      if (!bounds) {
        throw new PatternError('a "{" that is not a valid quantifier — write "\\{" for a literal brace', 'syntax');
      }
      if (quantifiedAssertion) throw new PatternError('a quantifier applied to "^" or "$"', 'syntax');
      this.lazySuffix();
      node = { t: 'repeat', node, min: bounds.min, max: bounds.max };
    }

    if (this.peek() === CP_STAR || this.peek() === CP_PLUS || this.peek() === CP_LBRACE) {
      throw new PatternError('a quantifier applied to a quantifier', 'syntax');
    }
    return node;
  }

  private lazySuffix(): void {
    if (this.peek() === CP_QUESTION) this.i++;
  }

  private atom(): { node: Node; fromGroup: boolean } {
    const c = this.next();
    if (c === undefined) throw new PatternError('ends unexpectedly', 'syntax');

    if (c === CP_LPAREN) {
      if (this.peek() === CP_QUESTION) {
        if (this.cp[this.i + 1] === CP_COLON) {
          this.i += 2;
        } else {
          const kind = this.cp[this.i + 1];
          const what =
            kind === CP_EQ || kind === CP_BANG ? 'a lookahead' : kind === CP_LT ? 'a lookbehind or named group' : 'an extended group';
          throw new PatternError(`${what} is not supported — the pattern engine here is linear-time and cannot simulate it`, 'unsupported');
        }
      }
      const inner = this.alternation();
      if (this.next() !== CP_RPAREN) throw new PatternError('an unbalanced "("', 'syntax');
      return { node: inner, fromGroup: true };
    }

    const plain = (node: Node) => ({ node, fromGroup: false });

    if (c === CP_RPAREN) throw new PatternError('an unbalanced ")"', 'syntax');
    if (c === CP_LBRACKET) return plain(this.charClass());
    if (c === CP_RBRACKET) throw new PatternError('a lone "]"', 'syntax');

    if (c === CP_LBRACE) throw new PatternError('a "{" with nothing to repeat — write "\\{" for a literal brace', 'syntax');
    if (c === CP_RBRACE) throw new PatternError('a lone "}" — write "\\}" for a literal brace', 'syntax');
    if (c === CP_DOT) return plain({ t: 'char', set: { negated: true, ranges: DOT_EXCLUDED } });
    if (c === CP_CARET) return plain({ t: 'assert', at: 'start' });
    if (c === CP_DOLLAR) return plain({ t: 'assert', at: 'end' });
    if (c === CP_STAR || c === CP_PLUS || c === CP_QUESTION) throw new PatternError('a quantifier with nothing to repeat', 'syntax');
    if (c === CP_BACKSLASH) return plain({ t: 'char', set: this.escape(false) });

    return plain({ t: 'char', set: { negated: false, ranges: [c, c] } });
  }

  private charClass(): Node {
    const negated = this.peek() === CP_CARET;
    if (negated) this.i++;

    const ranges: number[] = [];

    for (;;) {
      const c = this.next();
      if (c === undefined) throw new PatternError('an unterminated "["', 'syntax');
      if (c === CP_RBRACKET) break;

      let lo: number;
      if (c === CP_BACKSLASH) {
        const esc = this.escape(true);
        const isSingle = !esc.negated && esc.ranges.length === 2 && esc.ranges[0] === esc.ranges[1];
        if (!isSingle) {
          ranges.push(...(esc.negated ? complementRanges(esc.ranges) : esc.ranges));
          continue;
        }
        lo = esc.ranges[0]!;
      } else {
        lo = c;
      }

      if (this.peek() === CP_DASH && this.cp[this.i + 1] !== undefined && this.cp[this.i + 1] !== CP_RBRACKET) {
        this.i++;
        const h = this.next()!;
        const hi = h === CP_BACKSLASH ? this.singleEscape() : h;
        if (hi < lo) throw new PatternError('a character range that runs backwards', 'syntax');
        ranges.push(lo, hi);
      } else {
        ranges.push(lo, lo);
      }
    }

    return { t: 'char', set: { negated, ranges: normaliseRanges(ranges) } };
  }

  private singleEscape(): number {
    const esc = this.escape(true);
    if (esc.negated || esc.ranges.length !== 2 || esc.ranges[0] !== esc.ranges[1]) {
      throw new PatternError('a shorthand class cannot be the end of a character range', 'syntax');
    }
    return esc.ranges[0]!;
  }

  private escape(inClass: boolean): CharSet {
    const c = this.next();
    if (c === undefined) throw new PatternError('ends with a lone "\\"', 'syntax');

    switch (c) {
      case CP_d:
        return { negated: false, ranges: DIGIT };
      case CP_D:
        return { negated: true, ranges: DIGIT };
      case CP_w:
        return { negated: false, ranges: WORD };
      case CP_W:
        return { negated: true, ranges: WORD };
      case CP_s:
        return { negated: false, ranges: SPACE };
      case CP_S:
        return { negated: true, ranges: SPACE };
      case CP_t:
        return lit(0x09);
      case CP_n:
        return lit(0x0a);
      case CP_v:
        return lit(0x0b);
      case CP_f:
        return lit(0x0c);
      case CP_r:
        return lit(0x0d);
      case CP_0:
        return lit(0x00);
      case CP_x:
        return lit(this.hex(2));
      case CP_u:
        return lit(this.unicodeEscape());
      case CP_b:
        if (inClass) return lit(0x08); // External: `[\b]` is a backspace, per the spec.
        throw new PatternError('a word boundary (\\b) is not supported', 'unsupported');
      case CP_B:
        throw new PatternError('a word boundary (\\B) is not supported', 'unsupported');
      case CP_p:
      case CP_P:
        throw new PatternError('a Unicode property escape (\\p{…}) is not supported', 'unsupported');
      case CP_k:
        throw new PatternError('a named backreference (\\k<…>) is not supported', 'unsupported');
      default:
        if (c >= CP_1 && c <= CP_9) {
          throw new PatternError(
            'a backreference (\\1…\\9) is not supported — it is the construct that makes matching exponential',
            'unsupported',
          );
        }
        if (c === CP_DASH) {
          if (inClass) return lit(c);
          throw new PatternError('"\\-" is only an escape inside "[…]"', 'syntax');
        }
        if (SYNTAX_ESCAPABLE.has(c)) return lit(c);
        throw new PatternError(`"\\${String.fromCodePoint(c)}" is not a recognised escape`, 'syntax');
    }
  }

  private hex(n: number): number {
    let v = 0;
    for (let k = 0; k < n; k++) {
      const c = this.next();
      if (c === undefined) throw new PatternError('a truncated hex escape', 'syntax');
      const d = hexDigit(c);
      if (d < 0) throw new PatternError('a malformed hex escape', 'syntax');
      v = v * 16 + d;
    }
    return v;
  }

  private unicodeEscape(): number {
    if (this.peek() !== CP_LBRACE) return this.hex(4);

    this.i++;
    let v = 0;
    let digits = 0;
    while (this.peek() !== CP_RBRACE) {
      const c = this.next();
      if (c === undefined) throw new PatternError('an unterminated \\u{…}', 'syntax');
      const d = hexDigit(c);
      if (d < 0) throw new PatternError('a malformed \\u{…}', 'syntax');
      v = v * 16 + d;
      if (++digits > 6 || v > 0x10ffff) throw new PatternError('a \\u{…} above the Unicode range', 'syntax');
    }
    this.i++;
    if (digits === 0) throw new PatternError('an empty \\u{}', 'syntax');
    return v;
  }

  private tryBraceQuantifier(): { min: number; max: number | null } | null {
    const save = this.i;
    this.i++;

    const min = this.digits();
    if (min === null) {
      this.i = save;
      return null;
    }

    let max: number | null = min;
    if (this.peek() === CP_COMMA) {
      this.i++;
      if (this.peek() === CP_RBRACE) {
        max = null;
      } else {
        max = this.digits();
        if (max === null) {
          this.i = save;
          return null;
        }
      }
    }
    if (this.peek() !== CP_RBRACE) {
      this.i = save;
      return null;
    }
    this.i++;

    if (max !== null && max < min) throw new PatternError('a repetition count that runs backwards', 'syntax');
    if (min > MAX_REPEAT || (max !== null && max > MAX_REPEAT)) {
      throw new PatternError(`a repetition count above ${MAX_REPEAT}`, 'too_large');
    }
    return { min, max };
  }

  private digits(): number | null {
    let v: number | null = null;
    for (;;) {
      const c = this.peek();
      if (c === undefined || c < CP_0 || c > CP_9) break;
      v = (v ?? 0) * 10 + (c - CP_0);
      this.i++;
      if (v > MAX_REPEAT) throw new PatternError(`a repetition count above ${MAX_REPEAT}`, 'too_large');
    }
    return v;
  }

  private peek(): number | undefined {
    return this.cp[this.i];
  }

  private next(): number | undefined {
    return this.cp[this.i++];
  }
}

function lit(cp: number): CharSet {
  return { negated: false, ranges: [cp, cp] };
}

const MAX_CODE_POINT = 0x10ffff;

function normaliseRanges(ranges: readonly number[]): number[] {
  const pairs: Array<[number, number]> = [];
  for (let i = 0; i < ranges.length; i += 2) pairs.push([ranges[i]!, ranges[i + 1]!]);
  pairs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const out: number[] = [];
  for (const [lo, hi] of pairs) {
    const lastHi = out.length > 0 ? out[out.length - 1]! : null;
    if (lastHi !== null && lo <= lastHi + 1) {
      if (hi > lastHi) out[out.length - 1] = hi;
    } else {
      out.push(lo, hi);
    }
  }
  return out;
}

function complementRanges(ranges: readonly number[]): number[] {
  const merged = normaliseRanges(ranges);
  const out: number[] = [];
  let next = 0;

  for (let i = 0; i < merged.length; i += 2) {
    const lo = merged[i]!;
    const hi = merged[i + 1]!;
    if (lo > next) out.push(next, lo - 1);
    next = Math.max(next, hi + 1);
  }
  if (next <= MAX_CODE_POINT) out.push(next, MAX_CODE_POINT);
  return out;
}

function hexDigit(c: number): number {
  if (c >= CP_0 && c <= CP_9) return c - CP_0;
  if (c >= 0x61 && c <= 0x66) return c - 0x61 + 10;
  if (c >= 0x41 && c <= 0x46) return c - 0x41 + 10;
  return -1;
}

const CP_PIPE = 0x7c;
const CP_LPAREN = 0x28;
const CP_RPAREN = 0x29;
const CP_LBRACKET = 0x5b;
const CP_RBRACKET = 0x5d;
const CP_LBRACE = 0x7b;
const CP_RBRACE = 0x7d;
const CP_STAR = 0x2a;
const CP_PLUS = 0x2b;
const CP_QUESTION = 0x3f;
const CP_DOT = 0x2e;
const CP_CARET = 0x5e;
const CP_DOLLAR = 0x24;
const CP_BACKSLASH = 0x5c;
const CP_DASH = 0x2d;
const CP_COMMA = 0x2c;
const CP_COLON = 0x3a;
const CP_EQ = 0x3d;
const CP_BANG = 0x21;
const CP_LT = 0x3c;
const CP_0 = 0x30;
const CP_1 = 0x31;
const CP_9 = 0x39;
const CP_B = 0x42;
const CP_D = 0x44;
const CP_P = 0x50;
const CP_S = 0x53;
const CP_W = 0x57;
const CP_b = 0x62;
const CP_d = 0x64;
const CP_f = 0x66;
const CP_k = 0x6b;
const CP_n = 0x6e;
const CP_p = 0x70;
const CP_r = 0x72;
const CP_s = 0x73;
const CP_t = 0x74;
const CP_u = 0x75;
const CP_v = 0x76;
const CP_w = 0x77;
const CP_x = 0x78;

interface Fragment {
  readonly start: number;
  readonly out: Array<readonly [number, 'x' | 'y']>;
}

class Compiler {
  private readonly prog: Inst[] = [];

  compile(node: Node): Inst[] {
    const entry = this.emit(OP_JMP);
    const frag = this.node(node);
    this.prog[entry]!.x = frag.start;
    this.patch(frag.out, this.emit(OP_MATCH));
    return this.prog;
  }

  private emit(op: number, set?: CharSet): number {
    if (this.prog.length >= MAX_NFA_STATES) {
      throw new PatternError(`needs more than ${MAX_NFA_STATES} automaton states — simplify it, or lower a repetition count`, 'too_large');
    }
    this.prog.push(set === undefined ? { op, x: -1, y: -1 } : { op, set, x: -1, y: -1 });
    return this.prog.length - 1;
  }

  private patch(out: Fragment['out'], target: number): void {
    for (const [at, slot] of out) this.prog[at]![slot] = target;
  }

  private node(n: Node): Fragment {
    switch (n.t) {
      case 'empty': {
        const pc = this.emit(OP_JMP);
        return { start: pc, out: [[pc, 'x']] };
      }
      case 'char': {
        const pc = this.emit(OP_CHAR, n.set);
        return { start: pc, out: [[pc, 'x']] };
      }
      case 'assert': {
        const pc = this.emit(n.at === 'start' ? OP_ASSERT_START : OP_ASSERT_END);
        return { start: pc, out: [[pc, 'x']] };
      }
      case 'concat': {
        let frag = this.node(n.parts[0]!);
        const start = frag.start;
        for (let k = 1; k < n.parts.length; k++) {
          const next = this.node(n.parts[k]!);
          this.patch(frag.out, next.start);
          frag = next;
        }
        return { start, out: frag.out };
      }
      case 'alt':
        return this.alternatives(n.options, 0);
      case 'repeat':
        return this.repeat(n.node, n.min, n.max);
    }
  }

  private alternatives(options: readonly Node[], from: number): Fragment {
    if (from === options.length - 1) return this.node(options[from]!);
    const split = this.emit(OP_SPLIT);
    const a = this.node(options[from]!);
    this.prog[split]!.x = a.start;
    const b = this.alternatives(options, from + 1);
    this.prog[split]!.y = b.start;
    return { start: split, out: [...a.out, ...b.out] };
  }

  private repeat(node: Node, min: number, max: number | null): Fragment {
    if (min === 0 && max === null) {
      const split = this.emit(OP_SPLIT);
      const body = this.node(node);
      this.prog[split]!.x = body.start;
      this.patch(body.out, split);
      return { start: split, out: [[split, 'y']] };
    }

    if (min === 1 && max === null) {
      const body = this.node(node);
      const split = this.emit(OP_SPLIT);
      this.prog[split]!.x = body.start;
      this.patch(body.out, split);
      return { start: body.start, out: [[split, 'y']] };
    }

    if (min === 0) {
      return this.optionalChain(node, max!);
    }

    let first: Fragment | null = null;
    let frag: Fragment | null = null;
    for (let k = 0; k < min; k++) {
      const copy = this.node(node);
      if (frag === null) first = copy;
      else this.patch(frag.out, copy.start);
      frag = copy;
    }

    if (max === min) return { start: first!.start, out: frag!.out };

    const tail = max === null ? this.repeat(node, 0, null) : this.optionalChain(node, max - min);
    this.patch(frag!.out, tail.start);
    return { start: first!.start, out: tail.out };
  }

  private optionalChain(node: Node, count: number): Fragment {
    if (count === 0) {
      const pc = this.emit(OP_JMP);
      return { start: pc, out: [[pc, 'x']] };
    }
    const split = this.emit(OP_SPLIT);
    const body = this.node(node);
    this.prog[split]!.x = body.start;
    const rest = this.optionalChain(node, count - 1);
    this.patch(body.out, rest.start);
    return { start: split, out: [...rest.out, [split, 'y']] };
  }
}

export class LinearPattern {
  private readonly seen: Int32Array;
  private generation = 0;

  private constructor(
    readonly source: string,
    private readonly prog: readonly Inst[],
  ) {
    this.seen = new Int32Array(prog.length).fill(-1);
  }

  static compile(source: string): LinearPattern {
    return new LinearPattern(source, new Compiler().compile(new Parser(source).parse()));
  }

  get stateCount(): number {
    return this.prog.length;
  }

  test(input: string): boolean {
    const cp = Array.from(input, (c) => c.codePointAt(0)!);
    const len = cp.length;

    let clist: number[] = [];
    let nlist: number[] = [];

    this.generation++;
    this.addThread(clist, 0, 0, len);

    for (let pos = 0; ; pos++) {
      if (clist.length === 0) return false;

      if (pos === len) {
        for (const pc of clist) if (this.prog[pc]!.op === OP_MATCH) return true;
        return false;
      }

      const c = cp[pos]!;
      this.generation++;
      nlist.length = 0;

      for (const pc of clist) {
        const inst = this.prog[pc]!;
        if (inst.op === OP_CHAR && inSet(inst.set!, c)) this.addThread(nlist, inst.x, pos + 1, len);
      }

      const swap = clist;
      clist = nlist;
      nlist = swap;
    }
  }

  private addThread(list: number[], pc: number, pos: number, len: number): void {
    const stack = [pc];

    while (stack.length > 0) {
      const p = stack.pop()!;
      if (p < 0 || p >= this.prog.length) continue;
      if (this.seen[p] === this.generation) continue;
      this.seen[p] = this.generation;

      const inst = this.prog[p]!;
      switch (inst.op) {
        case OP_SPLIT:
          stack.push(inst.y, inst.x);
          break;
        case OP_JMP:
          stack.push(inst.x);
          break;
        case OP_ASSERT_START:
          if (pos === 0) stack.push(inst.x);
          break;
        case OP_ASSERT_END:
          if (pos === len) stack.push(inst.x);
          break;
        default:
          list.push(p);
      }
    }
  }
}
