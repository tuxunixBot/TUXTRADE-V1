import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import './index.css';

let appMounted = false;

function renderBootFallback(msg: string) {
  if (appMounted) return;
  const rootEl = document.getElementById('root');
  if (!rootEl) return;
  rootEl.textContent = '';

  const wrap = document.createElement('div');
  wrap.style.cssText =
    'min-height:100vh;background:#05080e;color:#e8eef7;display:flex;align-items:center;justify-content:center;padding:24px;font-family:system-ui,-apple-system,sans-serif;';

  const card = document.createElement('div');
  card.style.cssText =
    'max-width:440px;width:100%;background:#0b0f18;border:1px solid #2a3547;border-radius:12px;padding:20px;';

  const title = document.createElement('div');
  title.style.cssText = 'font-weight:700;font-size:14px;color:#e5404a;margin-bottom:8px;';
  title.textContent = 'TuxTrade failed to start';

  const body = document.createElement('div');
  body.style.cssText =
    'font-size:12px;color:#cbd5e1;line-height:1.5;word-break:break-word;margin-bottom:14px;';
  body.textContent = msg;

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Reload App';
  btn.style.cssText =
    'padding:8px 14px;border-radius:8px;border:none;background:#5d94e8;color:#05080e;font-weight:700;font-size:12px;cursor:pointer;';
  btn.onclick = () => window.location.reload();

  card.append(title, body, btn);
  wrap.appendChild(card);
  rootEl.appendChild(wrap);
}

window.addEventListener('error', (e) => {
  if (!appMounted) {
    renderBootFallback(e.message || 'Unexpected startup error.');
  }
});

window.addEventListener('unhandledrejection', (e) => {
  if (!appMounted) {
    const reason = e.reason instanceof Error ? e.reason.message : String(e.reason || 'Startup rejection.');
    renderBootFallback(reason);
  }
});

try {
  const rootEl = document.getElementById('root');
  if (!rootEl) {
    throw new Error('Root element #root was not found.');
  }
  createRoot(rootEl).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  );
  appMounted = true;
} catch (err) {
  renderBootFallback(err instanceof Error ? err.message : 'Failed to mount TuxTrade.');
}
