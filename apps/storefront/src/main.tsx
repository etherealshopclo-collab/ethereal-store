import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import { App } from './App';

const CHUNK_RELOAD_KEY = 'ethereal_chunk_reload_once';
if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    try {
      if (sessionStorage.getItem(CHUNK_RELOAD_KEY) === '1') {
        return;
      }
      sessionStorage.setItem(CHUNK_RELOAD_KEY, '1');
      event.preventDefault();
      window.location.reload();
    } catch {
      // Ignore storage errors
    }
  });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <App />
    </BrowserRouter>
  </StrictMode>
);

