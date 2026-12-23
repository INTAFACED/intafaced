import { createRoot } from 'react-dom/client';
import '../base/fonts.css';
import { Exchange } from './exchange';
import { Page } from './page';

const element = document.getElementById('root');
if (!element) throw new Error('The page has no root element');
createRoot(element).render(<Page exchange={new Exchange()} />);
