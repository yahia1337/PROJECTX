import './index.css';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { initMobileSyncListeners } from './lib/versionSync';

declare global {
  interface Window {
    __fluentraBooted?: boolean;
    __fluentraShowBootError?: (reason?: string) => void;
  }
}

initMobileSyncListeners();

try {
  const rootEl = document.getElementById('root');
  if (!rootEl) {
    throw new Error('Root mount element was not found.');
  }
  createRoot(rootEl).render(<App />);
  window.__fluentraBooted = true;
} catch (err) {
  const msg = err instanceof Error ? err.message : String(err);
  if (typeof window.__fluentraShowBootError === 'function') {
    window.__fluentraShowBootError(msg);
  }
}
