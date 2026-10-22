import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
// En premier : repère une installation existante avant toute écriture des réglages.
import './store/onboarding';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import './styles/app.css';
import './styles/themes.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary what="app">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
