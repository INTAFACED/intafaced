import { createHash } from 'node:crypto';
import type { Plugin } from 'vite';
import { DESK_OUTLINE_KEY } from './desk-outline';
import { DESK_PATHS } from './desk-paths';

const HOME_PATHS = ['/', '/home', '/home/'];
const FRAME_CAP_MS = 8000;

const deskOutlineScript = `
    if (${JSON.stringify([...DESK_PATHS])}.indexOf(location.pathname) >= 0) {
      drop();
      var kept = JSON.parse(localStorage.getItem(${JSON.stringify(DESK_OUTLINE_KEY)}) || 'null');
      var asked = new URLSearchParams(location.search);
      var plain = Array.from(asked.keys()).every(function (name) { return name === 'symbol' || name === 'layout'; });
      var sameLayout = !asked.get('layout') || (kept && asked.get('layout') === kept.layout);
      var sameWindow = kept && kept.width === innerWidth && kept.height === innerHeight;
      if (!plain || !sameLayout || !sameWindow || html.getAttribute('data-product') !== 'desktop') return;
      var draw = function (surface) {
        var part = document.createElement('div');
        Object.assign(part.style, surface.look, {
          position: 'fixed',
          left: surface.box[0] + 'px',
          top: surface.box[1] + 'px',
          width: surface.box[2] + 'px',
          height: surface.box[3] + 'px',
        });
        return part;
      };
      var outline = document.createElement('div');
      outline.id = 'desk-outline';
      outline.setAttribute('aria-hidden', 'true');
      Object.assign(outline.style, { position: 'fixed', inset: '0', zIndex: '2147483647', backgroundColor: kept.room.look.backgroundColor });
      [kept.room].concat(kept.panels).forEach(function (surface) { outline.append(draw(surface)); });
      html.append(outline);
      var hold = function (visibility) {
        var root = document.getElementById('root');
        if (root && root.style.visibility !== visibility) root.style.visibility = visibility;
        return root;
      };
      var reveal = function () {
        outline.remove();
        hold('');
        follow.disconnect();
        removeEventListener('error', failed, true);
        clearTimeout(limit);
      };
      var failed = function (event) {
        if (!event.target || event.target.nodeName !== 'IMG') reveal();
      };
      var stands = function () {
        var root = hold('hidden');
        if (!root) return false;
        var panel = root.querySelector('.pd-slot[data-panel]');
        if (panel) return panel.getBoundingClientRect().width > 0;
        if (root.querySelector('[role="alert"], [data-venue-reconnecting]')) return true;
        var screen = root.querySelector('main') || root;
        return !root.querySelector('.loading, .room-loading, [aria-busy="true"]') && screen.textContent.trim() !== '';
      };
      var twoFramesOn = function () {
        if (outline.isConnected && stands()) reveal();
      };
      var follow = new MutationObserver(function () {
        if (stands()) requestAnimationFrame(function () { requestAnimationFrame(twoFramesOn); });
      });
      follow.observe(document, { childList: true, subtree: true, characterData: true });
      addEventListener('error', failed, true);
      var limit = setTimeout(reveal, ${FRAME_CAP_MS});
      return;
    }`;

export const BOOT_SCRIPT = `(function () {
  var html = document.documentElement;
  // the product whose colours and sizes the frame is drawn in, until the app follows it (shared/product.ts)
  html.setAttribute('data-product', matchMedia('(min-width: 1024px)').matches ? 'desktop' : 'phone');
  // the frame leaves the page once it is done (or at once where it never shows), so nothing outside #root matches a
  // page's own selectors (issue 13567); the script runs in the head, before the frame is parsed
  var drop = function () {
    var go = function () {
      var frame = document.getElementById('boot-frame');
      if (frame) frame.remove();
    };
    if (document.readyState === 'loading') addEventListener('DOMContentLoaded', go);
    else go();
  };
  try {
    ${deskOutlineScript}
    if (${JSON.stringify(HOME_PATHS)}.indexOf(location.pathname) < 0) return drop();
    html.setAttribute('data-boot', 'home');
    // Home's root ends the frame; before it, the shell and its loading states ("Opening room…") are still the frame's
    // to cover, and any other content with no loading state left is not Home. Checked once per DOM batch, and the
    // watch ends with the frame
    var settle = function () {
      var root = document.getElementById('root');
      if (!root) return false;
      if (root.querySelector('[data-testid="if-home"]')) return true;
      return !root.querySelector('.loading') && root.textContent.trim() !== '';
    };
    var done = function () {
      html.removeAttribute('data-boot');
      drop();
      watch.disconnect();
      removeEventListener('error', done, true);
      clearTimeout(cap);
    };
    var watch = new MutationObserver(function () {
      if (settle()) done();
    });
    watch.observe(document, { childList: true, subtree: true, characterData: true });
    // a script or stylesheet that fails to load, or an uncaught error, ends the frame (capture: load errors don't bubble)
    addEventListener('error', done, true);
    var cap = setTimeout(done, ${FRAME_CAP_MS});
  } catch (e) {
    html.removeAttribute('data-boot');
    drop();
  }
})();
`;

export function homeBoot(small: (script: string) => string = (script) => script): Plugin {
  let base = '/';
  return {
    name: 'intafaced:home-boot',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      base = config.base;
    },
    generateBundle(_options, bundle) {
      const source = small(BOOT_SCRIPT);
      const fileName = `assets/boot-${createHash('sha256').update(source).digest('hex').slice(0, 10)}.js`;
      this.emitFile({ type: 'asset', fileName, source });
      const html = bundle['index.html'];
      if (!html || html.type !== 'asset' || typeof html.source !== 'string') return this.error('home-boot: index.html is missing');
      if (!html.source.includes('</title>')) return this.error('home-boot: index.html has no <title>');
      html.source = html.source.replace('</title>', `</title>\n    <script src="${base}${fileName}"></script>`);
    },
  };
}
