import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { CrashBoundary } from './components/bugReport/CrashBoundary';
import { SmallScreenNotice } from './components/layout/SmallScreenNotice';
import { deleteUnusedImages } from './db/images';
import { applyAppearance } from './lib/appearance';
import { installErrorLog, recordError } from './lib/errorLog';
import { trackPreviousPages } from './lib/routes';
import { getSettings, subscribeSettings } from './lib/settings';
import { applyStyleConstants } from './lib/styleConstants';
import './styles/index.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element in index.html');

installErrorLog();
trackPreviousPages();
applyStyleConstants(document.documentElement);
// The chosen look (Settings > Appearance), now and whenever it changes here or in another tab.
applyAppearance(document.documentElement, getSettings().appearance);
subscribeSettings(() => applyAppearance(document.documentElement, getSettings().appearance));
// Images no map or note uses any more (see src/db/images.ts). Nothing shows if it fails.
deleteUnusedImages().catch((error: unknown) => {
  console.error('Couldn’t clean up unused images', error);
  recordError(error, 'cleaning up unused images');
});

createRoot(root).render(
  <StrictMode>
    <CrashBoundary fullWindow>
      <App />
      {/* Inside the boundary, so it goes away with the app if everything crashes. */}
      <SmallScreenNotice />
    </CrashBoundary>
  </StrictMode>,
);
