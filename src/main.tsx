import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { CrashBoundary } from './components/bugReport/CrashBoundary';
import { installErrorLog } from './lib/errorLog';
import './styles/index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element in index.html');

installErrorLog();

createRoot(root).render(
  <StrictMode>
    <CrashBoundary fullWindow>
      <App />
    </CrashBoundary>
  </StrictMode>,
);
