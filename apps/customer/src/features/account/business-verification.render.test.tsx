// @vitest-environment happy-dom
import { renderToString } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import betaScreens from '../../app/beta-screens.json';
import { betaRoomList } from '../../app/beta-volt';
import { betaHidden } from '../../app/feature-registry';
import { rooms } from '../../app/navigation';
import { BusinessVerification } from './BusinessVerification';

describe('/identbusiness copy and card layout (#6177)', () => {
  it('keeps its note inside the step region and drops "Verification is decided by the verification service"', () => {
    const html = renderToString(<BusinessVerification />);
    expect(html).not.toContain('verification service');
    const host = document.createElement('div');
    host.innerHTML = html;
    const step = host.querySelector('[data-region="step"]')!;
    expect(step.textContent).toContain('If a step is unavailable for your account or region, that page explains why.');
    const room = host.querySelector('.lt-room')!;
    const looseParagraphs = Array.from(room.children).filter((el) => el.tagName === 'P');
    expect(looseParagraphs).toHaveLength(0);
  });
});

describe('/identbusiness where the beta leaves the merchant set-up out (#13186)', () => {
  afterEach(() => vi.unstubAllGlobals());

  const hrefs = () => {
    const host = document.createElement('div');
    host.innerHTML = renderToString(<BusinessVerification />);
    return { text: host.textContent, links: Array.from(host.querySelectorAll('a'), (a) => a.getAttribute('href')!) };
  };

  it('says companies cannot be verified in this beta, and every link it draws opens a room the beta shows', () => {
    vi.stubGlobal('__BETA_VOLT_ROOMS__', betaRoomList(betaScreens.rooms, rooms));
    const { text, links } = hrefs();
    expect(links.filter(betaHidden)).toEqual([]);
    expect(links).toEqual(['/verification', '/home']);
    expect(text).toContain('Companies cannot be verified in this beta');
  });

  it('links each merchant step in every other build', () => {
    expect(hrefs().links).toEqual([
      '/pay/onboarding/business',
      '/pay/onboarding/verification',
      '/pay/onboarding/go-live',
      '/pay/merchant',
      '/verification',
    ]);
  });
});
