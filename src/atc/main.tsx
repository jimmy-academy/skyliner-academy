import { createRoot } from 'react-dom/client';
import App from './App';
import '../styles.css';
import './atc.css';

createRoot(document.getElementById('root')!).render(<App />);

// The same service worker as the railway game stores both for offline play.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('../sw.js', { scope: '../' }).catch(() => {});
    navigator.serviceWorker.ready.then(() => window.dispatchEvent(new Event('offline-ready'))).catch(() => {});
  });
}
