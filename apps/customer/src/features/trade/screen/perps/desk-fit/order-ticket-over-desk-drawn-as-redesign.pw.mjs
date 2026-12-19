import { deskRoles, openDesk, showPart, useDemoNode } from '../testing/desk-fit.test-util.mjs';
import { expect, test } from '@playwright/test';

useDemoNode();

for (const [width, height] of [
  [1710, 985],
  [1440, 900],
  [390, 844],
]) {
  test(`desk at ${width}x${height}: the order ticket over the desk is drawn as the redesign's (S13), nothing in it cut`, async ({
    page,
  }) => {
    await openDesk(page, width, height);
    const roles = await deskRoles(page);
    if (width >= 1024) await page.getByTestId('perps-layouts').getByRole('button', { name: 'Options', exact: true }).click();
    else {
      await showPart(page, 'Order');
      await page.getByTestId('perps-ticket').getByRole('button', { name: 'Panel menu' }).click();
      await page.getByTestId('perps-ticket-remove').click();
      await expect(page.getByTestId('perps-phone-tabs').getByRole('button', { name: 'Order', exact: true })).toHaveCount(0);
      await expect(page.getByTestId('perps-phone-tabs').getByRole('button', { name: 'Chart', exact: true })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
    }
    await page.getByTestId('perps-chart-long').click();
    const card = page.getByTestId('perps-floating-ticket');
    await expect(card).toBeInViewport({ ratio: 0.5 });
    const ticket = card.getByTestId('perps-ticket');
    const price = ticket.getByRole('textbox', { name: 'Price', exact: true });
    await price.focus();
    await page.keyboard.press('End');

    const look = roundPx(
      await card.evaluate((el) => {
        const style = (q) => getComputedStyle(q instanceof Element ? q : el.querySelector(q));
        const box = (q) => (q instanceof Element ? q : el.querySelector(q)).getBoundingClientRect();
        const probe = document.createElement('span');
        el.append(probe);
        const role = (token) => {
          probe.style.color = `var(${token})`;
          return getComputedStyle(probe).color;
        };
        const text1 = role('--lit-text-1');
        const text2 = role('--lit-text-2');
        const focus = role('--lit-focus');
        probe.remove();
        const price = el.querySelector('[data-testid="perps-ticket-price"]').closest('.lt-field');
        const priceRow = price.querySelector(':scope > .lt-field-row');
        const keys = [...el.querySelectorAll('.pdt-keys .lit-button')];
        const fields = el.querySelector('.pdt-fields');
        return {
          card: { radius: style(el).borderRadius, padding: style(el).padding, blur: style(el).backdropFilter },
          title: {
            size: style('.lo-ticket-title').fontSize,
            gap: style('.lo-ticket-title').columnGap,
            market: style('.lo-ticket-sym').fontWeight,
          },
          sides: {
            height: box('[data-lit-part="sides"]').height,
            padding: style('[data-lit-part="sides"]').padding,
            gap: style('[data-lit-part="sides"]').columnGap,
            chosen: [
              box('[data-lit-part="sides"] [aria-pressed="true"]').height,
              style('[data-lit-part="sides"] [aria-pressed="true"]').fontWeight,
            ],
            other: [
              style('[data-lit-part="sides"] [aria-pressed="false"]').fontWeight,
              style('[data-lit-part="sides"] [aria-pressed="false"]').color,
            ],
          },
          fields: {
            gap: style(fields).rowGap,
            name: style(price.querySelector(':scope > label')).color,
            control: box(priceRow).height,
            radius: style(priceRow).borderRadius,
          },
          ring: [style(priceRow).outlineStyle, style(priceRow).outlineWidth, style(priceRow).outlineColor],
          bidAsk: {
            underName: box(price.querySelector(':scope > small')).left < box(priceRow).left,
            size: style(price.querySelector(':scope > small')).fontSize,
            color: style(price.querySelector(':scope > small')).color,
          },
          estimate: [style('.pdt-estimate .lt-strong').fontWeight, style('.pdt-estimate > .lt-note').color],
          keys: keys.map((k) => [k.getBoundingClientRect().height, style(k).borderRadius, style(k).fontWeight]),
          keyGap: style('.pdt-keys').columnGap,
          text1,
          text2,
          focus,
          cut: [
            ...el.querySelectorAll('label, button, small, .lt-note, .lo-ticket-title, input, select, [data-testid="perps-ticket-cost"]'),
          ]
            .filter((part) => part.getClientRects().length > 0)
            .filter((part) => {
              const at = part.getBoundingClientRect();
              const edge = el.getBoundingClientRect();
              const wider =
                part.tagName !== 'INPUT' && part.scrollWidth > part.clientWidth + 1 && getComputedStyle(part).overflowX !== 'visible';
              return wider || at.left < edge.left - 0.5 || at.right > edge.right + 0.5;
            })
            .map((part) => part.textContent.trim() || part.getAttribute('aria-label') || part.tagName),
        };
      }),
    );

    expect(look.card).toEqual({ radius: '4px', padding: expect.any(String), blur: expect.stringContaining('blur(') });
    expect(look.title).toEqual({ size: width < 1024 ? '17px' : roles.body, gap: '8px', market: roles.strong });
    const phone = width < 1024;
    expect(look.sides).toMatchObject({
      height: phone ? 32 : roles.control,
      gap: '0px',
      chosen: [phone ? 24 : roles.control - 4, roles.strong],
    });
    expect(look.fields).toMatchObject({ name: phone ? look.text1 : look.text2, control: phone ? 32 : roles.control, radius: '4px' });
    expect(look.ring, 'the focused price wears a 2px ring').toEqual(['solid', '2px', look.focus]);
    expect(look.bidAsk).toEqual({ underName: true, size: phone ? '10.5px' : roles.micro, color: look.text2 });
    expect(look.estimate).toEqual([roles.strong, look.text2]);
    const corner = phone ? '4px' : expect.any(String);
    expect(look.keys).toEqual([
      [32, corner, roles.strong],
      [32, corner, roles.strong],
    ]);
    expect(look.cut).toEqual([]);
  });
}

function roundPx(value) {
  if (typeof value === 'number') return Math.round(value * 10) / 10;
  if (typeof value === 'string') return value.replace(/-?\d*\.?\d+px/g, (m) => `${Math.round(parseFloat(m) * 10) / 10}px`);
  if (Array.isArray(value)) return value.map(roundPx);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, roundPx(v)]));
  return value;
}
