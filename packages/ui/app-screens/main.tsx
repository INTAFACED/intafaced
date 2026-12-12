import { createRoot } from 'react-dom/client';
import '../src/lit/fonts.css';
import '../src/lit/lit.css';
import '../src/app/app.css';
import '../src/app/components/parts.css';
import '../src/app/components/parts-shared.css';
import '../src/app/components/parts-tools.css';
import { Screens } from './screens.js';

const root = document.getElementById('root');
if (!root) throw new Error('no #root');
createRoot(root).render(<Screens />);
