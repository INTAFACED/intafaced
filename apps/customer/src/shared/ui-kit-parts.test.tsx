// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Paths from the package root, where vitest runs. Server rendering has no browser store; read the stored preferences once.
vi.mock('./preferences', async (original) => {
  const real = await original<typeof import('./preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});
import { Button, DataTable, Dialog, EmptyState, Field } from './ui';

const html = (node: React.ReactElement) => renderToStaticMarkup(node);
const dom = (node: React.ReactElement) => {
  const box = document.createElement('div');
  box.innerHTML = html(node);
  return box;
};

describe("the everyday screens' shared parts are the desk's kit parts (#13344)", () => {
  it("Button is the kit's button in the tone its variant names, keeping its type, name and state", () => {
    const tones = { primary: 'primary', secondary: 'secondary', ghost: 'quiet', danger: 'down', chrome: 'primary' } as const;
    for (const [variant, tone] of Object.entries(tones)) {
      const button = dom(<Button variant={variant as keyof typeof tones}>Go</Button>).querySelector('button')!;
      expect(button.className, variant).toBe('lit-button');
      expect(button.dataset.tone, variant).toBe(tone);
      expect(button.type).toBe('button');
      expect(button.textContent).toBe('Go');
    }
    const submit = dom(
      <Button type="submit" variant="secondary" disabled aria-label="Send now" className="pay-send">
        Send
      </Button>,
    ).querySelector('button')!;
    expect(submit.type).toBe('submit');
    expect(submit.disabled).toBe(true);
    expect(submit.getAttribute('aria-label')).toBe('Send now');
    expect(submit.classList.contains('pay-send')).toBe(true);
    expect(dom(<Button>Default</Button>).querySelector('button')!.dataset.tone).toBe('primary');
  });

  it("Field is the kit's field, its error drawn as the kit's error part and named by the input", () => {
    const box = dom(<Field label="Amount" name="amount" error="Enter an amount" />);
    const input = box.querySelector('input')!;
    expect(box.querySelector('label')!.className).toBe('lt-field');
    const help = box.querySelector(`#${CSS.escape(input.getAttribute('aria-describedby')!)}`)!;
    expect(help.getAttribute('data-part')).toBe('error');
    expect(help.textContent).toBe('Enter an amount');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(
      dom(<Field label="Note" name="note" hint="Optional" />)
        .querySelector('small')!
        .hasAttribute('data-part'),
    ).toBe(false);
  });

  it("EmptyState is the kit's empty state, its title a heading", () => {
    const box = dom(<EmptyState title="No requests yet">Your support requests show here.</EmptyState>);
    expect(box.firstElementChild!.className).toBe('lt-empty');
    expect(box.querySelector('h3.lt-empty-title')!.textContent).toBe('No requests yet');
    expect(box.querySelector('p.lt-empty-body')!.textContent).toBe('Your support requests show here.');
  });

  it("Dialog is the kit's dialog, named by its title, with its close key", () => {
    const box = dom(
      <Dialog title="New alert" onClose={() => undefined}>
        <p>Body</p>
      </Dialog>,
    );
    const dialog = box.querySelector('dialog')!;
    expect(dialog.className).toBe('lt-dialog');
    const title = dialog.querySelector('header.lt-sheet-head > h2.lt-sheet-title')!;
    expect(dialog.getAttribute('aria-labelledby')).toBe(title.id);
    expect(title.textContent).toBe('New alert');
    expect(dialog.querySelector('header > button')!.getAttribute('aria-label')).toBeTruthy();
    expect(dialog.querySelector('.lt-sheet-body > p')!.textContent).toBe('Body');
  });

  it("DataTable is the kit's table in its named scrolling region", () => {
    const box = dom(
      <DataTable headers={['Asset', 'Amount']} label="Deposits">
        <tr>
          <td>USDC</td>
          <td>TEST 1.00</td>
        </tr>
      </DataTable>,
    );
    const region = box.querySelector('[role="region"]')!;
    expect(region.className).toBe('lt-table-scroll');
    expect(region.getAttribute('aria-label')).toBe('Deposits');
    expect(region.querySelector('table')!.className).toBe('lt-table');
  });

  it("the shared sheet takes its look from the kit's roles: no old name, raw colour, pixel size or own font", () => {
    const css = readFileSync('src/shared/styles.css', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const outsideQueries = css.replace(/@media[^{]*\{/g, '{');
    expect(css).not.toMatch(/--(?:color-|font-sans\b|text-1[458]\b|spacing-)/);
    expect(css).not.toMatch(/--if-(?!space-|dur-|ease)/);
    expect(css).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(/i);
    expect(css).not.toMatch(/@font-face|\bInter\b/);
    expect(outsideQueries.match(/(?<![\w.])\d*\.?\d+px\b/g)?.filter((px) => !['1px', '2px'].includes(px)) ?? []).toEqual([]);
    expect(css).not.toMatch(/\.button\b|\.empty-state\b|\.dialog\b/);
  });
});
