import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Buy and the coin page's buy card are the desk's ticket on the kit's roles: no old token name, raw colour or pixel size
// (a query's width is a pixel size custom properties can't reach, as look-drift allows).
const read = (file: string) => readFileSync(new URL(file, import.meta.url), 'utf8');
const OLD = /--(?:color-|font-sans|text-1[458]\b|spacing-)|--if-(?!space-|dur-|ease)/;
const RAW = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|(?<![\w.])(?!0px\b|1px\b|2px\b)\d*\.?\d+px\b/;

describe('Buy and the coin page take the desk ticket’s look from the kit', () => {
  for (const file of ['./buy.css', '../../../coin/screen/coin-room.css']) {
    // Catches: Buy and the coin page's buy card losing the desk's order ticket look again; nothing typed reads the card's sheet.
    it(`${file} holds no old name, raw colour or pixel size`, () => {
      const css = read(file)
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/@(?:media|container)[^{]*/g, '');
      expect(css).not.toMatch(OLD);
      expect(css).not.toMatch(RAW);
    });
  }

  // Catches: Buy and the coin page's buy card losing the desk's order ticket look again; nothing typed reads the card's sheet.
  it('the card is the kit’s dense ticket, with Buy and Sell as its sides', () => {
    const card = read('./BuyCard.tsx');
    expect(card).toContain(`import './buy.css';`);
    expect(card).toContain('data-lit-ticket="dense"');
    expect(card).toContain(`marks={{ 'data-lit-part': 'sides' }}`);
  });

  // Catches: Buy and the coin page's buy card losing the desk's order ticket look again; nothing typed reads the card's sheet.
  it('the room sets the ticket beside its orders, in one region', () => {
    const room = read('./index.tsx');
    const desk = room.slice(room.indexOf('data-testid="buy-desk"'));
    expect(desk.indexOf('<BuyCard')).toBeGreaterThan(0);
    expect(desk.indexOf('<YourOrders />')).toBeGreaterThan(desk.indexOf('<BuyCard'));
  });
});
