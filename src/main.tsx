import React, { Suspense, lazy } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import App from './App';
import { restoreReturnHash } from './supabase';
import { SITE_EVENT } from './siteSwitch';
import './index.css';

// The app loaded, so the start page's one-time self-heal reload (index.html) can be used again next time.
try { sessionStorage.removeItem('optimus27.healed'); } catch { /* storage blocked */ }

// Google sends people back to the site root; put the page they signed in from (#mypass, #admin, #scan) back.
restoreReturnHash();

// The admin panel and the scanner are not linked from the site; open /admin or /scan (or /#admin and /#scan on
// hosts without SPA rewrites, which is the reliable URL on GitHub Pages, served under a sub-path).
const AdminPage = lazy(() => import('./AdminPage'));
const ScanPage = lazy(() => import('./ScanPage'));
const base = import.meta.env.BASE_URL.replace(/\/+$/, '');
const path = window.location.pathname.replace(/\/+$/, '');
const isAdmin = path === base + '/admin' || window.location.hash === '#admin';
const isScan = path === base + '/scan' || window.location.hash === '#scan';

// One React root for the page. On the dev server a code change can run this file again; reusing the root
// re-renders in place instead of starting a second copy of the site below the first.
const w = window as typeof window & { __optimusRoot?: Root };
const root = (w.__optimusRoot ??= createRoot(document.getElementById('root')!));
// "← SITE" in the admin panel or the scanner: show the site in this same page (no reload, no intro screens).
window.addEventListener(SITE_EVENT, () => root.render(<React.StrictMode><App /></React.StrictMode>));
root.render(
  <React.StrictMode>
    {isAdmin ? <Suspense fallback={null}><AdminPage /></Suspense>
      : isScan ? <Suspense fallback={null}><ScanPage /></Suspense>
      : <App />}
  </React.StrictMode>
);
