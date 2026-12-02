/* ------------------------------------------------------------------ *
 *  "← SITE" in the admin panel and the scanner: go straight to the site's home page.
 *  No page reload, so neither the loading screen nor the ENTER screen plays again; main.tsx
 *  swaps the panel for the site in the same page, and the site starts on its home page.
 * ------------------------------------------------------------------ */
export const SKIP_GATE_KEY = 'optimus27.skipGate';
// Set once the visitor is in (past ENTER, or on the control room / scanner): later page loads in this tab show the
// short loading cover instead of the full speedometer (see index.html).
export const ENTERED_KEY = 'optimus27.entered';
export const markEntered = () => { try { sessionStorage.setItem(ENTERED_KEY, '1'); } catch { /* storage blocked */ } };
export const SITE_EVENT = 'optimus27:site';
// The admin panel's site switches, read when the site starts (main.tsx). staff: an admin opened the site in this tab,
// so it shows the real site (with a reminder) even while maintenance mode is on.
export const siteStatus = { maintenance: false, registrationsOpen: true, staff: false };
export const STAFF_VIEW_KEY = 'optimus27.staffView';
export const markStaffView = () => { try { sessionStorage.setItem(STAFF_VIEW_KEY, '1'); } catch { /* storage blocked */ } };
export const PAGE_EVENT = 'optimus27:page';

/** Opens the scanner or the admin panel in this page, as a new history entry: the browser's Back button returns to
 *  where it was opened from (My Pass), and Forward opens it again. main.tsx shows the page for the address. */
export const openStaffPage = (hash: '#scan' | '#admin') => {
  history.pushState(null, '', import.meta.env.BASE_URL + hash);
  window.scrollTo(0, 0);
  window.dispatchEvent(new Event(PAGE_EVENT));
};

export const openSite = () => {
  try { sessionStorage.setItem(SKIP_GATE_KEY, '1'); } catch { /* storage blocked: the site just shows ENTER */ }
  history.replaceState(null, '', import.meta.env.BASE_URL);
  document.title = "OPTIMUS '27 · KPR Institute of Engineering and Technology";
  window.scrollTo(0, 0);
  window.dispatchEvent(new Event(SITE_EVENT));
};

/** Read by the site as it starts: true when it was opened from "← SITE". Reading does not clear it (React may run
 *  the start-up twice); the site calls clearSkipGate once it is up. */
export const peekSkipGate = () => {
  try { if (sessionStorage.getItem(SKIP_GATE_KEY) === '1') return true; } catch { /* storage blocked */ }
  // Back / Forward into the site as a new page load (the scanner or admin panel had been opened as a page of its own,
  // e.g. from a bookmark or after Google sign-in): the visitor already came through ENTER, so it is skipped.
  try {
    const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    return nav?.type === 'back_forward';
  } catch { return false; }
};
export const clearSkipGate = () => {
  try { sessionStorage.removeItem(SKIP_GATE_KEY); } catch { /* storage blocked */ }
};
