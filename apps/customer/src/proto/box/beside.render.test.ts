// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { chromium } from '@playwright/test';
import { expect, it } from 'vitest';
import type { FormSpec } from './actions';
import { planOf } from './plan';
import { getWorld } from './store';

const here = (path: string) => new URL(path, import.meta.url);
const css = (path: string) => readFileSync(here(path), 'utf8');
const ui = '../../../../../packages/ui/';
const geist = createRequire(here(`${ui}package.json`)).resolve('@fontsource-variable/geist/files/geist-latin-wght-normal.woff2');

// Catches: an error beside a form's field standing higher than its field, or a limit wrapping to a second line
it('keeps every error beside its field no higher than the field, and a limit on one line even at 168 px, in the real styles and typeface', async () => {
  const w = getWorld();
  w.ready = true;
  w.coins = [{ coin: 'BTC', name: 'Bitcoin', perp: 'BTC-PERP', spot: 'BTC-USDC', last: '60000', change: '0', volume: '1' }];
  w.positions = [
    {
      symbol: 'BTC-PERP',
      coin: 'BTC',
      side: 'long',
      size: '0.1',
      entryPrice: '150000',
      markPrice: '160000',
      unrealisedPnl: '1',
      margin: '1',
      leverageBps: 100000,
    },
  ];
  w.cash = { spot: '8250.50', futures: '8250.50' };
  w.held = { BTC: '0.2' };
  w.feeBps = { spot: '10', perp: '5' };
  const specs: FormSpec[] = [
    { form: 'withdraw', amount: '99999999', method: 'bank' },
    { form: 'trade', side: 'buy', coin: 'BTC', amount: '99999999' },
    { form: 'trade', side: 'sell', coin: 'BTC', amount: '99' },
    { form: 'move', from: 'futures', amount: '99999999' },
    { form: 'convert', from: 'BTC', to: 'USDC', amount: '99' },
  ];
  const texts = specs.flatMap((spec) => {
    const beside = planOf(spec)!.beside!;
    return [beside.text, beside.hidden];
  });
  const full = planOf(specs[0]!)!.problem!;
  const others = (
    [
      { form: 'withdraw', amount: '1', method: 'bank' },
      { form: 'deposit', amount: '1', method: 'bank' },
      { form: 'trade', side: 'buy', coin: 'BTC', amount: '1' },
      { form: 'convert', from: 'USDC', to: 'BTC', amount: '1' },
      { form: 'alert', coin: 'BTC', amount: '60000' },
    ] satisfies FormSpec[]
  ).map((spec) => {
    const plan = planOf(spec)!;
    return plan.beside?.text ?? plan.problem!;
  });
  const { takeProfit, stopLoss } = planOf({ form: 'protect', symbol: 'BTC-PERP', takeProfit: '1', stopLoss: '9999999' })!.wrong!;
  others.push(takeProfit!, stopLoss!);
  const same = planOf({ form: 'convert', from: 'BTC', to: 'BTC', amount: '1' })!.problem!;
  const choices = ['USDC', 'BTC', 'ETH', 'SOL', 'HYPE', 'AVAX'].map((coin) => `<button>${coin}</button>`).join('');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const face = `@font-face{font-family:'Geist Variable';font-weight:100 900;src:url(data:font/woff2;base64,${readFileSync(geist, 'base64')})}`;
    const sheets = [face, css(`${ui}src/app/app.css`), css('./measures.css'), css('./box.css')];
    const beside = (text: string) => `<div class="bx-at"><div class="bx-field"></div><p class="bx-problem">${text}</p></div>`;
    const form = [
      ...[...texts, ...others, 'Type a take profit or stop loss price first.'].map(beside),
      `<div class="bx-at"><div class="bx-choice">${choices}</div><p class="bx-problem">${same}</p></div>`,
      beside(full),
    ].map((row) => `<span>Amount</span>${row}`);
    const narrow = texts.map((text) => `<div class="bx-at"><p class="bx-problem" style="flex:0 0 168px">${text}</p></div>`);
    await page.setContent(
      `<style>${sheets.join('\n')}</style><body class="app" data-system="app" data-palette="titanium"><div class="bx"><div class="bx-box" style="block-size:900px"><div class="bx-form">${form.join('')}</div>${narrow.join('')}</div></div>`,
    );
    const seen = await page.evaluate(async () => {
      const loaded = await document.fonts.load("13px 'Geist Variable'");
      return {
        faces: loaded.length,
        rows: [...document.querySelectorAll('.bx-problem')].map((p) => {
          const box = p.getBoundingClientRect();
          return {
            text: p.textContent,
            width: box.width,
            height: box.height,
            lines: Math.round(box.height / parseFloat(getComputedStyle(p).lineHeight)),
          };
        }),
      };
    });
    expect(seen.faces).toBe(1);
    const high = seen.rows.filter((row) => row.height > 32).map((row) => row.text);
    const wrapped = seen.rows.filter((row) => row.lines !== 1).map((row) => row.text);
    const limits = wrapped.filter((text) => texts.includes(text!));
    expect(seen.rows).toHaveLength(texts.length * 2 + others.length + 3);
    expect(high).toEqual([]);
    expect(limits).toEqual([]);
    expect(wrapped).toContain(full);
    expect(seen.rows.slice(-texts.length).every((row) => row.width === 168)).toBe(true);
  } finally {
    await browser.close();
  }
});
