import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/app.css';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';

import { isNativeIosApp } from './utils/nativeBridge';

// Register PWA Service Worker for instant app shell & persistent multi-zoom map tile caching
// (skipped inside the native iOS app where dist/ is bundled locally and URLCache caches tiles)
if (!isNativeIosApp() && 'serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
    if (navigator.storage && typeof navigator.storage.persist === 'function') {
      navigator.storage.persist().catch(() => {});
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>
);
