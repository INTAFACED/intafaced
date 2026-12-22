import { createRoot } from 'react-dom/client';
import './bare/bare.css';
import { Bare } from './bare/Bare';
import { start } from './live';

// The head script does this before the first paint; a dev server has no head script.
document.documentElement.removeAttribute('data-look');
document.getElementById('boot-frame')?.remove();

const element = document.getElementById('root');
if (!element) throw new Error('Customer root element is missing');
start();
createRoot(element).render(<Bare />);
