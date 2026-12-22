import { lazy, StrictMode, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import { markNativeShell } from './lib/platform';
import './index.css';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import BrandedLoader from './components/BrandedLoader';
import { ToastProvider } from './components/Toast';
import { publicFormFromLocation } from './routes';
import { prefetchPublicForm } from './lib/formPrefetch';
import { isHelpPath } from './lib/help';
import { installBackdropClose } from './lib/backdropClose';

// The Help page (manuals and setup guides) opens in its own tab and needs no
// sign-in, so it is drawn on its own, without the app around it.
// eslint-disable-next-line react/only-export-components -- the entry file is never hot-swapped
const HelpPage = lazy(() => import('./components/HelpPage'));

// An institute's form link: ask for its data and code at once, before the app
// has even drawn, so the form appears as soon as possible.
const formRoute = publicFormFromLocation();
if (formRoute) {
  prefetchPublicForm(formRoute.token, formRoute.date);
  void import('./components/PublicFormPage').catch(() => { });
}

const container = document.getElementById('root');
if (!container) throw new Error('Root container #root was not found in the document.');

markNativeShell();
// A click on the dimmed area around any pop-up closes it.
installBackdropClose();

createRoot(container).render(
  <StrictMode>
    <ErrorBoundary>
      {isHelpPath() ? (
        <Suspense fallback={<BrandedLoader label="Opening help" />}>
          <HelpPage />
        </Suspense>
      ) : (
        <ToastProvider>
          <App />
        </ToastProvider>
      )}
    </ErrorBoundary>
  </StrictMode>,
);
