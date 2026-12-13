import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../../../../shared/styles.css';
import '../../../../app/lit-look-styles';
import { SigningPage } from './SigningPage';

const element = document.getElementById('root');
if (!element) throw new Error('Signing page root element is missing');
createRoot(element).render(
  <StrictMode>
    <SigningPage />
  </StrictMode>,
);
