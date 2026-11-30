import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { GetStarted } from './GetStarted';
import { STEP_ORDER, type Step } from './started';
import { HOME_LINKS } from './links';

// Each short name under Your next step's progress opens its step, as its row inside All steps does.
const steps: Step[] = STEP_ORDER.map((id) => ({
  id,
  status: id === 'register' ? 'done' : 'todo',
  href: {
    register: '/uc/account',
    verify: '/verification',
    secure: '/uc/safe',
    deposit: '/uc/recharge',
    trade: '/trade/buy',
    alert: HOME_LINKS.priceAlert,
  }[id],
}));

const labels = (html: string) => /<ol class="hm-step-labels"[^>]*>(.*?)<\/ol>/s.exec(html)?.[1] ?? '';

describe('Your next step: the step bar', () => {
  it('makes each step label a link to the same place as its row', () => {
    const html = renderToString(<GetStarted steps={steps} onHide={() => {}} />);
    const bar = labels(html);
    const links = [...bar.matchAll(/<a [^>]*href="([^"]*)"[^>]*data-label-step="([^"]*)"[^>]*>(.*?)<\/a>/gs)].map((m) => ({
      href: (m[1] ?? '').replaceAll('&amp;', '&'),
      step: m[2],
    }));
    expect(links).toEqual(steps.map((step) => ({ href: step.href, step: step.id })));
    expect(html.match(/ data-step="/g)).toHaveLength(steps.length);
    expect(bar).toMatch(/href="\/notifications\?view=alerts"[^>]*>[^<]*(<[^>]*>)*Price alert/);
  });

  it('keeps the bar out of the tab order and away from screen readers: the All steps rows carry the same links', () => {
    const html = renderToString(<GetStarted steps={steps} onHide={() => {}} />);
    expect(html).toMatch(/<ol class="hm-step-labels" aria-hidden="true">/);
    for (const link of labels(html).matchAll(/<a [^>]*>/g)) expect(link[0]).toContain('tabindex="-1"');
  });
});
