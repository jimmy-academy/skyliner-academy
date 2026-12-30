import { createRoot } from 'react-dom/client';
import App from './App';
import './styles.css';

createRoot(document.getElementById('root')!).render(<App />);

// Offline play: the service worker stores every file of the game on the first visit.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
    // an active worker means the files are stored: tell the level sheet
    navigator.serviceWorker.ready.then(() => window.dispatchEvent(new Event('offline-ready'))).catch(() => {});
  });
}
