import React, { Suspense, lazy } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import App from './App';
import Maintenance from './Maintenance';
import { BACKEND_ENABLED, fetchSiteStatus } from './backend';
import { restoreReturnHash } from './supabase';
import { SITE_EVENT, PAGE_EVENT, SKIP_GATE_KEY, siteStatus, STAFF_VIEW_KEY } from './siteSwitch';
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
type Page = 'admin' | 'scan' | 'site';
const pageOf = (): Page => {
  const path = window.location.pathname.replace(/\/+$/, '');
  if (path === base + '/admin' || window.location.hash === '#admin') return 'admin';
  if (path === base + '/scan' || window.location.hash === '#scan') return 'scan';
  return 'site';
};

// One React root for the page. On the dev server a code change can run this file again; reusing the root
// re-renders in place instead of starting a second copy of the site below the first.
const w = window as typeof window & { __optimusRoot?: Root };
const root = (w.__optimusRoot ??= createRoot(document.getElementById('root')!));
// The admin panel's switches (maintenance, registrations). Read before the site shows (the loading screen covers the
// wait, at most 3 s); if the server cannot be reached the site simply opens.
const refreshStatus = async () => {
  try { siteStatus.staff = sessionStorage.getItem(STAFF_VIEW_KEY) === '1'; } catch { /* storage blocked */ }
  if (!BACKEND_ENABLED) return;
  try {
    const s = await Promise.race([fetchSiteStatus(), new Promise<null>((r) => setTimeout(() => r(null), 3000))]);
    if (s) { siteStatus.maintenance = !!s.maintenance; siteStatus.registrationsOpen = s.registrations_open !== false; }
  } catch { /* the switches stay as they were */ }
};
// Staff reminder while maintenance is on: they see the real site, visitors do not.
const MaintenanceNote = () => (
  <div role="status" style={{ position: 'fixed', left: 12, bottom: 12, zIndex: 9000, padding: '8px 12px', font: "800 11px/1.3 'Archivo', sans-serif",
    letterSpacing: '.18em', textTransform: 'uppercase', color: '#1a1200', background: 'linear-gradient(180deg, #fde047, #f59e0b)',
    clipPath: 'polygon(7px 0, 100% 0, 100% calc(100% - 7px), calc(100% - 7px) 100%, 0 100%, 0 7px)' }}>
    Maintenance mode is on · visitors see the maintenance page
  </div>
);

let shown: Page | null = null;
let showSeq = 0;
const show = async (page: Page) => {
  if (page === shown) return;
  const seq = ++showSeq;
  // coming back to the site from the scanner or the admin panel: straight in, no loading or ENTER screen
  if (shown && page === 'site') {
    try { sessionStorage.setItem(SKIP_GATE_KEY, '1'); } catch { /* storage blocked */ }
    document.title = "OPTIMUS '27 · KPR Institute of Engineering and Technology";
  }
  shown = page;
  if (page === 'site') {
    await refreshStatus();
    if (seq !== showSeq) return;   // another page was asked for meanwhile
  }
  const maintenanceForVisitor = page === 'site' && siteStatus.maintenance && !siteStatus.staff;
  root.render(
    <React.StrictMode>
      {page === 'admin' ? <Suspense fallback={null}><AdminPage /></Suspense>
        : page === 'scan' ? <Suspense fallback={null}><ScanPage /></Suspense>
        : maintenanceForVisitor ? <Maintenance />
        : <>{siteStatus.maintenance && <MaintenanceNote />}<App /></>}
    </React.StrictMode>
  );
};
// "← SITE" in the admin panel or the scanner: show the site in this same page (no reload, no intro screens).
window.addEventListener(SITE_EVENT, () => show('site'));
// My Pass's OPEN SCANNER / OPEN ADMIN PANEL, and the browser's Back / Forward between them and the site.
window.addEventListener(PAGE_EVENT, () => show(pageOf()));
window.addEventListener('popstate', () => show(pageOf()));
show(pageOf());
