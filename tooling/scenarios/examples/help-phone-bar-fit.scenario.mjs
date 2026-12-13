import { defineScenario } from '../scenario-harness.mjs';

export const helpPhoneBarFitScenario = defineScenario({
  title: 'Help page at 390x844: hosted .app-cols has zero top padding on phone (#15408)',
  viewport: { width: 390, height: 844 },
  async run(ctx) {
    await ctx.goto('/help');
    const panel = ctx.page.locator('[data-room="help"] .app-panel').first();
    await panel.waitFor({ state: 'visible', timeout: 10000 });
    await ctx.screenshot('help-phone-top');
    const metrics = await ctx.page.evaluate(() => {
      const cols = document.querySelector('[data-room="help"] .app-cols');
      const bar = document.querySelector('header.app-topbar-p');
      const firstPanel = document.querySelector('[data-room="help"] .app-panel');
      return {
        paddingTop: cols ? Number.parseFloat(getComputedStyle(cols).paddingTop) : null,
        barEnd: bar ? Math.round(bar.getBoundingClientRect().bottom) : null,
        panelTop: firstPanel ? Math.round(firstPanel.getBoundingClientRect().top) : null,
      };
    });
    ctx.assert(metrics.paddingTop !== null, 'Help room .app-cols container must exist');
    ctx.assert(
      metrics.paddingTop === 0,
      `Help .app-cols top padding on phone is ${metrics.paddingTop}px (panelTop=${metrics.panelTop}px, barEnd=${metrics.barEnd}px), expected 0px`,
    );
  },
});
