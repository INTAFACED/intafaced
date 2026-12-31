import { createRoot } from 'react-dom/client';
import '../ui/glass/glass.css';
import '../ui/glass/primary.css';
import '../ui/glass/press.css';
import './pay-page.css';
import { PayPage } from './page';

const element = document.getElementById('root');
if (!element) throw new Error('The page has no root element');
createRoot(element).render(<PayPage />);
