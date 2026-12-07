import { useEffect } from 'react';

/** Sets `--if-banner-offset` to the TEST banner's height (28 px; deployment/test-banner.mjs), or 0 when there is no banner, and marks the banner as covering the top edge. */
export function useBannerOffset() {
  useEffect(() => {
    const apply = () => {
      const banner = document.getElementById('local-test-stack-banner');
      // The fixed banner covers the top edge too, so the Lit look's focus padding counts it (a11y trackObscuringBars).
      if (banner && !banner.hasAttribute('data-obscures')) banner.setAttribute('data-obscures', 'top');
      document.documentElement.style.setProperty(
        '--if-banner-offset',
        banner ? `${Math.round(banner.getBoundingClientRect().height)}px` : '0px',
      );
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(document.body, { childList: true });
    return () => observer.disconnect();
  }, []);
}
