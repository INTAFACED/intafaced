export interface ParsedSample {
  readonly name: string;
  readonly labels: Readonly<Record<string, string>>;
  readonly value: number;
}

export interface ParsedExposition {
  readonly help: Readonly<Record<string, string>>;
  readonly type: Readonly<Record<string, string>>;
  readonly samples: readonly ParsedSample[];
}

const SAMPLE_LINE = /^([a-zA-Z_:][a-zA-Z0-9_:]*)(\{.*\})? (.+)$/;
const LABEL_PAIR = /([a-zA-Z_][a-zA-Z0-9_]*)="((?:[^"\\]|\\.)*)"/g;

function unescapeLabel(value: string): string {
  return value.replace(/\\(.)/g, (_m, c: string) => (c === 'n' ? '\n' : c));
}

export function parseExposition(text: string): ParsedExposition {
  if (!text.endsWith('\n')) throw new Error('exposition must end with a newline');

  const help: Record<string, string> = {};
  const type: Record<string, string> = {};
  const samples: ParsedSample[] = [];

  for (const line of text.slice(0, -1).split('\n')) {
    if (line === '') continue;

    if (line.startsWith('# HELP ')) {
      const rest = line.slice('# HELP '.length);
      const space = rest.indexOf(' ');
      if (space < 0) throw new Error(`malformed HELP line: ${line}`);
      help[rest.slice(0, space)] = rest.slice(space + 1);
      continue;
    }

    if (line.startsWith('# TYPE ')) {
      const [name, kind, ...extra] = line.slice('# TYPE '.length).split(' ');
      if (!name || !kind || extra.length > 0) throw new Error(`malformed TYPE line: ${line}`);
      type[name] = kind;
      continue;
    }

    if (line.startsWith('#')) continue;

    const m = SAMPLE_LINE.exec(line);
    if (!m) throw new Error(`unparseable sample line: ${line}`);
    const [, name, labelBlob, rawValue] = m;

    const labels: Record<string, string> = {};
    if (labelBlob) {
      const inner = labelBlob.slice(1, -1);
      let consumed = 0;
      LABEL_PAIR.lastIndex = 0;
      let pair: RegExpExecArray | null;
      while ((pair = LABEL_PAIR.exec(inner)) !== null) {
        labels[pair[1] as string] = unescapeLabel(pair[2] as string);
        consumed += pair[0].length;
      }
      const separators = Object.keys(labels).length === 0 ? 0 : Object.keys(labels).length - 1;
      if (consumed + separators !== inner.length) throw new Error(`unparseable label block: ${labelBlob}`);
    }

    const value = rawValue === '+Inf' ? Infinity : rawValue === '-Inf' ? -Infinity : Number(rawValue);
    if (Number.isNaN(value) && rawValue !== 'NaN') throw new Error(`unparseable sample value: ${rawValue}`);

    samples.push({ name: name as string, labels, value });
  }

  return { help, type, samples };
}

export function metricNamesIn(text: string): ReadonlySet<string> {
  return new Set(parseExposition(text).samples.map((s) => s.name));
}
