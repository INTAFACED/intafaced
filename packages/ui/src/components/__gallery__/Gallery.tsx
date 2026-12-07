/**
 * Static gallery of the older kit's parts the founder console still uses, for eyeballing and the look gate's
 * `kit <part>` pictures. Not shipped: it is only mounted by the gallery's Vite entry (`packages/ui/gallery`).
 * Every figure here is TEST DATA for layout, labelled as such on the page.
 */
import * as React from 'react';
import { BrandBar } from '../../brand/brand.js';
import { HideBalancesProvider, Switch } from '../index.js';
import { KitSections } from './KitSections.js';

export function Gallery() {
  const [hidden, setHidden] = React.useState(false);
  const [redUp, setRedUp] = React.useState(false);

  return (
    <div className="if-app min-h-screen" data-up-color={redUp ? 'red' : undefined} id="gallery">
      <header className="sticky top-0 z-40 flex h-12 items-center gap-8 border-b border-line bg-bg px-4 md:px-6">
        <BrandBar />
      </header>

      <main className="mx-auto w-full max-w-306 px-0 py-8">
        <p className="mb-6 text-sm text-fg-2">UI kit gallery. All numbers are TEST DATA for layout, not real balances or prices.</p>
        <div className="mb-2 flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-fg-2">
            <Switch checked={hidden} onCheckedChange={setHidden} aria-label="Hide balances" /> Hide balances
          </label>
          <label className="flex items-center gap-2 text-sm text-fg-2">
            <Switch checked={redUp} onCheckedChange={setRedUp} aria-label="Red for up" /> Red for up
          </label>
        </div>

        <HideBalancesProvider hidden={hidden}>
          <KitSections />
        </HideBalancesProvider>
      </main>
    </div>
  );
}
