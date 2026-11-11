import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { CrashBoundary } from './components/bugReport/CrashBoundary';
import { SmallScreenNotice } from './components/layout/SmallScreenNotice';
import { installErrorLog } from './lib/errorLog';
import { trackPreviousPages } from './lib/routes';
import { applyStyleConstants } from './lib/styleConstants';
import './styles/index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element in index.html');

installErrorLog();
trackPreviousPages();
applyStyleConstants(document.documentElement);

createRoot(root).render(
  <StrictMode>
    <CrashBoundary fullWindow>
      <App />
      {/* Inside the boundary, so it goes away with the app if everything crashes. */}
      <SmallScreenNotice />
    </CrashBoundary>
  </StrictMode>,
);
