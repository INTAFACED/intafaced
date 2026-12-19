import { useEffect } from 'react';
import { useWorld } from '../box/store';
import { CoinPage } from './CoinPage';
import { Desk } from './Desk';
import { Home } from './Home';
import { startLive } from './live';
import { Markets } from './Markets';
import { evoRoute } from './route';
import './evo.css';

export default function Evo({ path, search }: { path: string; search: string }) {
  const w = useWorld();
  useEffect(() => {
    if (w.ready) startLive();
  }, [w.ready]);
  const route = evoRoute(path, search);
  if (!w.ready) return <div className="evo evo--waking" data-evo="" aria-busy="true" />;
  if (route === 'desk') return <Desk path={path} search={search} />;
  if (route === 'markets') return <Markets path={path} search={search} />;
  if (route === 'coin') return <CoinPage path={path} coin={path.split('/')[2]!.toUpperCase()} />;
  return <Home path={path} />;
}
