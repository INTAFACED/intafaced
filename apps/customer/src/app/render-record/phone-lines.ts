export const ON_PHONE = '<!-- the phone app draws -->';

const mark = { same: 'as on the desktop', gone: 'not on the phone' } as const;
const MARKED = /^<!-- (as on the desktop|not on the phone): (\d+) -->$/;

function commonLengths(a: readonly string[], b: readonly string[]) {
  const wide = b.length + 1;
  const at = new Uint16Array((a.length + 1) * wide);
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      at[i * wide + j] = a[i] === b[j] ? at[(i + 1) * wide + j + 1]! + 1 : Math.max(at[(i + 1) * wide + j]!, at[i * wide + j + 1]!);
  return (i: number, j: number) => at[i * wide + j]!;
}

function fromDesktop(a: readonly string[], b: readonly string[]): string[] {
  const common = commonLengths(a, b);
  const out: string[] = [];
  const run = { same: 0, gone: 0 };
  const close = (kind: keyof typeof run) => {
    if (run[kind]) out.push(`<!-- ${mark[kind]}: ${run[kind]} -->`);
    run[kind] = 0;
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      close('gone');
      run.same++;
      i++;
      j++;
    } else if (i < a.length && (j === b.length || common(i + 1, j) >= common(i, j + 1))) {
      close('same');
      run.gone++;
      i++;
    } else {
      close('same');
      close('gone');
      out.push(b[j++]!);
    }
  }
  close('same');
  close('gone');
  return out;
}

/** External: A recording holds the desktop app's page whole, and of the phone app's only what it draws differently, so a change to a part both draw shows once. The counts make it complete: the phone's page can be rebuilt from it. */
export function foldPhone(page: string): string {
  const [desktop, phone] = page.split(`${ON_PHONE}\n`);
  return phone === undefined
    ? page
    : `${desktop}${ON_PHONE}\n${fromDesktop(desktop!.split('\n').slice(0, -1), phone.split('\n').slice(0, -1)).join('\n')}\n`;
}

export function unfoldPhone(recording: string): string {
  const [desktop, phone] = recording.split(`${ON_PHONE}\n`);
  if (phone === undefined) return recording;
  const above = desktop!.split('\n');
  let at = 0;
  const lines = phone
    .split('\n')
    .slice(0, -1)
    .flatMap((line) => {
      const [, kind, count] = MARKED.exec(line) ?? [];
      if (!kind) return [line];
      const from = at;
      at += Number(count);
      return kind === mark.same ? above.slice(from, at) : [];
    });
  return `${desktop}${ON_PHONE}\n${lines.join('\n')}\n`;
}
