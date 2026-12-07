/* ------------------------------------------------------------------ *
 *  Development-only stand-in for Supabase, switched on with `?mock` on the dev server.
 *  It lets every screen (My Pass, the scanner, certificates) be seen and clicked through
 *  without a Supabase project. State lives in this browser's localStorage. It is never
 *  part of a production build (supabase.ts only imports it when import.meta.env.DEV).
 * ------------------------------------------------------------------ */
import { EVENT_SCHEDULE } from './schedule';

type Ev = { event_id: string; day: number; attended: boolean };
type State = {
  user: { id: string; email: string } | null;
  profile: Record<string, string> | null;
  passes: { pass: string; day: number | null; team_name: string | null }[];
  events: Ev[];
  entry: number[];
};
const KEY = 'optimus27.mock';
const SUPER = 'work.sanjai26@gmail.com';
const load = (): State => {
  try { return { user: null, profile: null, passes: [], events: [], entry: [], ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; }
  catch { return { user: null, profile: null, passes: [], events: [], entry: [] }; }
};
// Fixed test participants for the certificate page, the same in every browser.
type Tester = { profile: Record<string, string>; passes: State['passes']; events: Ev[] };
const tester = (optimus_id: string, name: string, passes: State['passes'], events: string[]): Tester => ({
  profile: { optimus_id, name, email: `${name.toLowerCase().replace(/\s+/g, '.')}@preview.test`, college: 'KPR INSTITUTE' },
  passes,
  events: events.map((event_id) => ({ event_id, day: EVENT_SCHEDULE[event_id]?.day ?? 0, attended: false }))
});
const TESTERS: Tester[] = [
  // one-day pass (Feb 5): Paper Presentation, Technical Workshop, IPL Auction
  tester('OPT27-1001', 'JOSEPH VIJAY', [{ pass: 'oneday', day: 0, team_name: null }], ['paper', 'workshop-core', 'quiz-fun']),
  // two-day pass: two of each kind across Feb 5 and 6
  tester('OPT27-2045', 'PRIYA SHARMA', [{ pass: 'twoday', day: null, team_name: null }], ['paper', 'poster', 'workshop-core', 'workshop-track-2', 'photography', 'gaming']),
  // exclusive pass: every event except the hackathon (the events come from the pass)
  tester('OPT27-3187', 'ARUN KUMAR', [{ pass: 'exclusive', day: null, team_name: null }], []),
  // hackathon pass: the hackathon only
  tester('OPT27-4512', 'DIVYA RAMESH', [{ pass: 'hackathon', day: null, team_name: 'CODE TITANS' }], ['hackathon'])
];
const TPL_KEY = 'optimus27.mock.certTemplates';
const FB_KEY = 'optimus27.mock.feedback';
const GAL_KEY = 'optimus27.mock.gallery';
const STAY_KEY = 'optimus27.mock.stay';
const FOOD_KEY = 'optimus27.mock.food';
const readJson = <T,>(k: string, d: T): T => { try { return JSON.parse(localStorage.getItem(k) ?? 'null') ?? d; } catch { return d; } };
const titleOf = (id: string) => (id === 'quiz-fun' ? 'IPL Auction' : id.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()));

// The dev server's stand-in for Google's "Choose an account" page: the super admin, a participant, or any e-mail.
const chooseAccount = () => new Promise<string | null>((resolve) => {
  const wrap = document.createElement('div');
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-label', 'Choose an account');
  wrap.style.cssText = 'position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;background:rgba(2,6,23,.75);font-family:Inter,system-ui,sans-serif';
  const row = (title: string, sub: string) =>
    `<button data-email="${sub}" style="display:flex;width:100%;gap:12px;align-items:center;padding:12px 16px;border:0;border-top:1px solid #e2e8f0;background:#fff;text-align:left;cursor:pointer">` +
    `<span style="width:32px;height:32px;border-radius:50%;background:#1d4ed8;color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700">${title[0]}</span>` +
    `<span><span style="display:block;font-size:14px;color:#0f172a;font-weight:600">${title}</span><span style="display:block;font-size:12px;color:#475569">${sub}</span></span></button>`;
  wrap.innerHTML =
    '<div style="width:min(92vw,380px);background:#fff;border-radius:12px;overflow:hidden;box-shadow:0 20px 60px rgba(0,0,0,.4)">' +
    '<div style="padding:18px 16px 12px"><div style="font-size:18px;color:#0f172a;font-weight:600">Choose an account</div>' +
    '<div style="font-size:12px;color:#64748b;margin-top:4px">Dev preview: stands in for Google, which only the live site uses.</div></div>' +
    row('Super admin', SUPER) + row('Test participant', 'participant@preview.test') +
    '<form style="display:flex;gap:8px;padding:12px 16px;border-top:1px solid #e2e8f0"><input type="email" required placeholder="Use another account" style="flex:1;padding:8px 10px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;color:#0f172a"/>' +
    '<button style="padding:8px 12px;border:0;border-radius:6px;background:#1d4ed8;color:#fff;font-size:13px;cursor:pointer">Next</button></form>' +
    '<button data-cancel style="width:100%;padding:10px;border:0;border-top:1px solid #e2e8f0;background:#f8fafc;color:#475569;font-size:13px;cursor:pointer">Cancel</button></div>';
  const done = (v: string | null) => { wrap.remove(); resolve(v); };
  wrap.querySelectorAll<HTMLButtonElement>('button[data-email]').forEach((b) => b.addEventListener('click', () => done(b.dataset.email!)));
  wrap.querySelector('[data-cancel]')!.addEventListener('click', () => done(null));
  wrap.querySelector('form')!.addEventListener('submit', (e) => { e.preventDefault(); const v = (wrap.querySelector('input') as HTMLInputElement).value.trim().toLowerCase(); if (v) done(v); });
  document.body.appendChild(wrap);
});

export const createMock = () => {
  let s = load();
  const save = () => localStorage.setItem(KEY, JSON.stringify(s));
  const listeners = new Set<(e: string, session: { user: State['user'] } | null) => void>();
  const emit = () => listeners.forEach((cb) => cb('SIGNED_IN', s.user ? { user: s.user } : null));

  const fail = (message: string) => ({ data: null, error: { code: 'P0001', message } });
  const ok = (data: unknown) => ({ data, error: null });
  let admins = ['srsanthosh7117@gmail.com', 'work.sanjai26@gmail.com'];
  let scanners: { optimus_id: string; name: string; email: string; college: string; granted_by: string; granted_at: string }[] = [];

  const rpc = async (fn: string, a: Record<string, unknown> = {}) => {
    await new Promise((r) => setTimeout(r, 250));
    switch (fn) {
      case 'issue_optimus_id':
        s.profile = { optimus_id: 'OPT27-1001', name: a.p_name as string, email: s.user!.email, phone: a.p_phone as string, college: a.p_college as string, created_at: new Date().toISOString() };
        save();
        return ok(s.profile);
      case 'check_members':
        return ok((a.p_members as unknown[]).map(() => 'ok'));
      case 'submit_registration': {
        const pass = a.p_pass as string;
        const ids = pass === 'hackathon' ? ['hackathon']
          : pass === 'exclusive' ? Object.keys(EVENT_SCHEDULE).filter((id) => id !== 'hackathon')
          : (a.p_events as string[]);
        s.passes.push({ pass, day: (a.p_day as number | null) ?? null, team_name: (a.p_team_name as string | null) ?? null });
        ids.forEach((id) => { if (!s.events.some((e) => e.event_id === id)) s.events.push({ event_id: id, day: EVENT_SCHEDULE[id].day, attended: false }); });
        save();
        return ok({ id: 'mock-registration', amount: 299 });
      }
      case 'my_pass':
        return ok({ events: [...s.events].sort((x, y) => x.day - y.day), entry_days: s.entry, passes: s.passes });
      case 'qr_token': {
        // Same shape as the real one: readable lines (pass, ID, name, college, passes, events), then a signature.
        const passName: Record<string, string> = { hackathon: 'HACKATHON PASS', exclusive: 'EXCLUSIVE PASS', twoday: 'TWO-DAY PASS', oneday: 'ONE-DAY PASS' };
        const passes = s.passes.map((x) => passName[x.pass] + (x.pass === 'oneday' ? ` (${x.day === 1 ? 'FEB 6' : 'FEB 5'})` : '')).join(', ');
        const events = [...s.events].sort((x, y) => x.day - y.day).map((e) => titleOf(e.event_id)).join(', ');
        return ok([`OPTIMUS '27 PASS`, 'ID: OPT27-1001', `NAME: ${s.profile?.name ?? 'ASHA RAMAN'}`, `COLLEGE: ${s.profile?.college ?? 'KPR INSTITUTE'}`,
          `PASS: ${passes || 'NOT REGISTERED YET'}`, `EVENTS: ${events || '-'}`, 'SIG: mockmockmockmockmock'].join('\n'));
      }
      case 'lookup_participant':
        return ok({
          optimus_id: 'OPT27-1001', name: s.profile?.name ?? 'ASHA RAMAN', college: s.profile?.college ?? 'KPR INSTITUTE',
          manual: !/^OPTIMUS(27\||\s'27 PASS)/.test(String(a.p_code)),
          events: [...s.events].sort((x, y) => x.day - y.day).map((e) => ({ event_id: e.event_id, title: titleOf(e.event_id), day: e.day, attended: e.attended })),
          entry_days: s.entry
        });
      case 'unmark_attendance': {
        const day = a.p_day as number;
        let n = 0;
        if (a.p_mode === 'entry') { if (s.entry.includes(day)) { s.entry = s.entry.filter((d) => d !== day); n = 1; } }
        else s.events.forEach((e) => { if (e.event_id === a.p_event_id && e.attended) { e.attended = false; n = 1; } });
        save();
        return ok({ status: n ? 'unmarked' : 'none' });
      }
      case 'scan': {
        const day = a.p_day as number;
        const base = { optimus_id: 'OPT27-1001', name: s.profile?.name ?? 'ASHA R', college: s.profile?.college ?? 'KPR INSTITUTE', manual: (a.p_manual as boolean | null) ?? !/^OPTIMUS(27\||\s'27 PASS)/.test(String(a.p_code)), day };
        if (a.p_mode === 'entry') {
          if (s.entry.includes(day)) return ok({ ...base, status: 'already', at: new Date().toISOString() });
          s.entry.push(day); save();
          return ok({ ...base, status: 'marked', at: new Date().toISOString(), attendance_id: 'mock-entry' });
        }
        const id = a.p_event_id as string;
        const ev = s.events.find((e) => e.event_id === id);
        const withEv = { ...base, event_id: id, event_title: titleOf(id) };
        if (!ev) return ok({ ...withEv, status: 'not-registered', registered: s.events.map((e) => titleOf(e.event_id)) });
        if (ev.day !== day) return ok({ ...withEv, status: 'wrong-day', event_day: ev.day });
        if (ev.attended) return ok({ ...withEv, status: 'already', at: new Date().toISOString() });
        ev.attended = true; save();
        return ok({ ...withEv, status: 'marked', at: new Date().toISOString(), attendance_id: 'mock-' + id, warnings: s.entry.includes(day) ? [] : ['no-gate-entry'] });
      }
      case 'undo_scan': {
        const id = String(a.p_attendance_id);
        if (id === 'mock-entry') s.entry = []; else s.events.forEach((e) => { if ('mock-' + e.event_id === id) e.attended = false; });
        save();
        return ok({ ok: true });
      }
      // Certificates: the preview participant is OPT27-1001 with the name on the preview profile. The events come
      // only after the feedback form (kept in this browser, like the certificate designs).
      case 'claim_certificates':
      case 'submit_feedback': {
        const id = String(a.p_optimus_id ?? '').trim().toUpperCase();
        const nm = String(a.p_name ?? '').trim().replace(/\s+/g, ' ');
        // Either a fixed test participant (works in any browser) or the profile made in this browser.
        const who = TESTERS.find((t) => t.profile.optimus_id === id && t.profile.name === nm)
          ?? (s.profile && id === 'OPT27-1001' && nm === s.profile.name ? { profile: s.profile, passes: s.passes, events: s.events } : null);
        if (!who) {
          return fail('This Optimus ID and name do not belong to the same participant. Check both (name exactly as registered) and try again.');
        }
        const passes = [...new Set(who.passes.map((p) => p.pass))].sort();
        const ids = new Set<string>();
        for (const p of passes) {
          if (p === 'hackathon') ids.add('hackathon');
          else if (p === 'exclusive') Object.keys(EVENT_SCHEDULE).filter((e) => e !== 'hackathon').forEach((e) => ids.add(e));
        }
        if (passes.some((p) => p === 'oneday' || p === 'twoday')) who.events.forEach((e) => { if (e.event_id !== 'hackathon' || passes.includes('hackathon')) ids.add(e.event_id); });
        const events = [...ids].map((e) => ({ event_id: e, title: titleOf(e), day: EVENT_SCHEDULE[e]?.day ?? 0 })).sort((x, y) => x.day - y.day);
        const feedback = readJson<Record<string, unknown>[]>(FB_KEY, []);
        if (fn === 'submit_feedback') {
          if (!passes.length) return fail('This Optimus ID has no registered pass, so there is no certificate.');
          const rating = Number(a.p_rating);
          if (!(rating >= 1 && rating <= 5)) return fail('Rate the fest from 1 to 5 stars.');
          if (!['yes', 'maybe', 'no'].includes(String(a.p_recommend))) return fail('Say whether you would recommend OPTIMUS to a friend.');
          if (!EVENT_SCHEDULE[String(a.p_best_event ?? '')]) return fail('Pick your favourite event.');
          if (!String(a.p_liked ?? '').trim()) return fail('Tell us what you liked most.');
          if (!String(a.p_improve ?? '').trim()) return fail('Tell us what we can do better.');
          if (!feedback.some((f) => f.optimus_id === id && f.name === nm)) {
            feedback.unshift({
              optimus_id: id, name: nm, email: who.profile.email, college: who.profile.college, passes, events: events.map((e) => e.event_id),
              rating, best_event: a.p_best_event || null, liked: String(a.p_liked ?? '').trim(), improve: String(a.p_improve ?? '').trim(),
              recommend: a.p_recommend, created_at: new Date().toISOString()
            });
            localStorage.setItem(FB_KEY, JSON.stringify(feedback));
          }
        }
        const done = readJson<Record<string, unknown>[]>(FB_KEY, []).some((f) => f.optimus_id === id && f.name === nm);
        return ok({ optimus_id: id, name: nm, passes, feedback_done: done, events: done ? events : [] });
      }
      // Accommodation survey: the same test participants as certificates; answers kept in this browser.
      case 'stay_answer':
      case 'submit_stay_survey': {
        const id = String(a.p_optimus_id ?? '').trim().toUpperCase();
        const nm = String(a.p_name ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
        if (!/^OPT27-\d{4,5}$/.test(id)) return fail('Enter a valid Optimus ID (for example OPT27-4821).');
        const who = TESTERS.find((t) => t.profile.optimus_id === id && t.profile.name === nm)?.profile
          ?? (s.profile && id === 'OPT27-1001' && nm === s.profile.name ? s.profile : null);
        if (!who) return fail('This Optimus ID and name do not belong to the same participant. Check both (name exactly as registered) and try again.');
        const all = readJson<Record<string, unknown>[]>(STAY_KEY, []);
        if (fn === 'submit_stay_survey') {
          const need = a.p_need as boolean | null;
          if (need == null) return fail('Say whether you need accommodation.');
          const nights = [...new Set((a.p_nights as string[] | null) ?? [])].sort();
          if (need && !nights.length) return fail('Pick the nights you need a room for.');
          if (need && !['men', 'women'].includes(String(a.p_room))) return fail("Pick a men's or women's room.");
          const row = { optimus_id: id, name: nm, phone: who.phone, email: who.email, college: who.college, need,
            nights: need ? nights : [], room: need ? a.p_room : null, passes: [], updated_at: new Date().toISOString() };
          localStorage.setItem(STAY_KEY, JSON.stringify([row, ...all.filter((r) => r.optimus_id !== id)]));
        }
        const mine = readJson<Record<string, unknown>[]>(STAY_KEY, []).find((r) => r.optimus_id === id);
        return ok({ optimus_id: id, name: nm, answer: mine ? { need: mine.need, nights: mine.nights, room: mine.room, updated_at: mine.updated_at } : null });
      }
      case 'admin_list_stay':
        return ok(readJson(STAY_KEY, []));
      // Food survey: same test participants; answers kept in this browser.
      case 'food_answer':
      case 'submit_food_survey': {
        const id = String(a.p_optimus_id ?? '').trim().toUpperCase();
        const nm = String(a.p_name ?? '').trim().replace(/\s+/g, ' ').toUpperCase();
        if (!/^OPT27-\d{4,5}$/.test(id)) return fail('Enter a valid Optimus ID (for example OPT27-4821).');
        const tester = TESTERS.find((t) => t.profile.optimus_id === id && t.profile.name === nm);
        const who = tester?.profile ?? (s.profile && id === 'OPT27-1001' && nm === s.profile.name ? s.profile : null);
        if (!who) return fail('This Optimus ID and name do not belong to the same participant. Check both (name exactly as registered) and try again.');
        const all = readJson<Record<string, unknown>[]>(FOOD_KEY, []);
        if (fn === 'submit_food_survey') {
          if (a.p_need == null) return fail('Say whether you will take the food token.');
          const passes = [...new Set((tester?.passes ?? s.passes).map((x) => x.pass))];
          const row = { optimus_id: id, name: nm, phone: who.phone, email: who.email, college: who.college, need: !!a.p_need, passes, updated_at: new Date().toISOString() };
          localStorage.setItem(FOOD_KEY, JSON.stringify([row, ...all.filter((r) => r.optimus_id !== id)]));
        }
        const mine = readJson<Record<string, unknown>[]>(FOOD_KEY, []).find((r) => r.optimus_id === id);
        return ok({ optimus_id: id, name: nm, answer: mine ? { need: mine.need, updated_at: mine.updated_at } : null });
      }
      case 'site_status':
      case 'admin_set_site_flag': {
        const cur = readJson<{ maintenance: boolean; registrations_open: boolean }>('optimus27.mock.site', { maintenance: false, registrations_open: true });
        if (fn === 'admin_set_site_flag') {
          if (a.p_flag === 'maintenance') cur.maintenance = !!a.p_on;
          else if (a.p_flag === 'registrations_closed') cur.registrations_open = !a.p_on;
          else return fail('Unknown setting.');
          localStorage.setItem('optimus27.mock.site', JSON.stringify(cur));
        }
        return ok(cur);
      }
      case 'admin_list_food':
        return ok(readJson(FOOD_KEY, []));
      // Gallery: kept in this browser (previews and large versions), like the certificate designs.
      case 'gallery_list':
        return ok(readJson<Record<string, unknown>[]>(GAL_KEY, []).map(({ image: _image, ...rest }) => rest));
      case 'gallery_photo':
        return ok((readJson<Record<string, unknown>[]>(GAL_KEY, []).find((g) => g.id === a.p_id)?.image as string) ?? null);
      case 'admin_gallery_add': {
        const all = readJson<Record<string, unknown>[]>(GAL_KEY, []);
        const item = { id: crypto.randomUUID(), thumb: a.p_thumb, image: a.p_image, caption: String(a.p_caption ?? '').trim().slice(0, 80), tag: String(a.p_tag ?? '').trim().slice(0, 30) };
        try { localStorage.setItem(GAL_KEY, JSON.stringify([...all, item])); } catch { return fail('Preview storage is full: remove a photo first.'); }
        return ok({ id: item.id });
      }
      case 'admin_gallery_update': {
        const all = readJson<Record<string, unknown>[]>(GAL_KEY, []).map((g) => (g.id === a.p_id ? { ...g, caption: String(a.p_caption ?? '').trim(), tag: String(a.p_tag ?? '').trim() } : g));
        localStorage.setItem(GAL_KEY, JSON.stringify(all));
        return ok({ ok: true });
      }
      case 'admin_gallery_reorder': {
        const all = readJson<Record<string, unknown>[]>(GAL_KEY, []);
        const ids = a.p_ids as string[];
        localStorage.setItem(GAL_KEY, JSON.stringify([...all].sort((x, y) => ids.indexOf(x.id as string) - ids.indexOf(y.id as string))));
        return ok({ ok: true });
      }
      case 'admin_gallery_delete':
        localStorage.setItem(GAL_KEY, JSON.stringify(readJson<Record<string, unknown>[]>(GAL_KEY, []).filter((g) => g.id !== a.p_id)));
        return ok({ ok: true });
      case 'admin_list_feedback':
        return ok(readJson(FB_KEY, []));
      case 'certificate_template':
        return ok(readJson<Record<string, unknown>>(TPL_KEY, {})[String(a.p_event_id)] ?? null);
      case 'admin_certificate_templates':
        return ok(Object.entries(readJson<Record<string, { updated_at: string }>>(TPL_KEY, {})).map(([event_id, t]) => ({ event_id, updated_at: t.updated_at, updated_by: SUPER })));
      case 'admin_save_certificate_template': {
        const all = readJson<Record<string, unknown>>(TPL_KEY, {});
        all[String(a.p_event_id)] = { event_id: a.p_event_id, image: a.p_image, layout: a.p_layout, updated_at: new Date().toISOString() };
        try { localStorage.setItem(TPL_KEY, JSON.stringify(all)); } catch { return fail('Preview storage is full: remove a design first.'); }
        return ok({ ok: true });
      }
      case 'admin_delete_certificate_template': {
        const all = readJson<Record<string, unknown>>(TPL_KEY, {});
        delete all[String(a.p_event_id)];
        localStorage.setItem(TPL_KEY, JSON.stringify(all));
        return ok({ ok: true });
      }
      case 'my_access': {
        // the admins on the preview's list are staff; any other account is an ordinary participant
        const isAdmin = !!s.user && admins.includes(s.user.email);
        return ok({ admin: isAdmin, super: s.user?.email === SUPER, scanner: false, role: isAdmin ? 'admin' : null, event_ids: [] });
      }
      case 'admin_list_scanners':
        return ok(scanners);
      case 'admin_grant_scanner': {
        const id = String(a.p_optimus_id ?? '').trim().toUpperCase();
        if (!/^OPT27-\d{4,5}$/.test(id)) return fail('Enter a valid Optimus ID (for example OPT27-4821).');
        if (scanners.some((g) => g.optimus_id === id)) return fail(`${id} already has attendance-portal access.`);
        const name = id === 'OPT27-1001' ? s.profile?.name ?? 'ASHA RAMAN' : 'PREVIEW PARTICIPANT';
        scanners.unshift({ optimus_id: id, name, email: `${id.toLowerCase()}@preview.test`, college: 'KPR INSTITUTE', granted_by: s.user?.email ?? '', granted_at: new Date().toISOString() });
        return ok({ optimus_id: id, name });
      }
      case 'admin_revoke_scanner': {
        const before = scanners.length;
        scanners = scanners.filter((g) => g.optimus_id !== String(a.p_optimus_id).toUpperCase());
        return scanners.length < before ? ok({ ok: true }) : fail('This Optimus ID does not have attendance-portal access.');
      }
      case 'admin_list_admins':
        return ok([...admins].sort((x, y) => Number(y === SUPER) - Number(x === SUPER)).map((e) => ({ email: e, optimus_id: null, name: null, me: e === s.user?.email, super: e === SUPER })));
      case 'admin_add_admin': {
        const v = String(a.p_who ?? '').trim();
        const email = /^OPT27-\d{4,5}$/i.test(v) ? `${v.toLowerCase()}@preview.test` : v.toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail('Enter an Optimus ID (OPT27-4821) or a Google e-mail.');
        if (admins.includes(email)) return fail(`${email} is already an admin.`);
        admins.push(email);
        return ok({ email, optimus_id: null, name: null });
      }
      case 'admin_remove_admin': {
        const email = String(a.p_email).toLowerCase();
        if (email === SUPER) return fail('The super admin cannot be removed.');
        if (email === s.user?.email) return fail('You cannot remove yourself. Ask another admin to do it.');
        admins = admins.filter((e) => e !== email);
        return ok({ ok: true });
      }
      default:
        return fail('Not available in preview mode.');
    }
  };

  // from('table').select()...: every chained call returns the builder; awaiting it gives the table's rows.
  const from = (table: string) => {
    let single = false;
    const result = () => {
      if (table === 'profiles') return single ? s.profile : s.profile ? [s.profile] : [];
      if (table === 'staff') return single ? { role: 'admin', event_ids: [] } : [];
      const me = { optimus_id: 'OPT27-1001', name: s.profile?.name ?? 'ASHA RAMAN', college: s.profile?.college ?? 'KPR INSTITUTE', email: s.user?.email ?? '', phone: s.profile?.phone ?? '' };
      if (table === 'attendance' && s.profile) {
        const at = new Date().toISOString();
        const row = (kind: 'entry' | 'event', event_id: string | null, day: number) => ({ kind, event_id, day, scanned_at: at, scanned_by: 'gate@kpr.test', manual: true, profiles: me });
        return [...s.entry.map((d) => row('entry', null, d)), ...s.events.filter((e) => e.attended).map((e) => row('event', e.event_id, e.day))];
      }
      if (table === 'registrations' && s.profile) {
        return s.passes.map((p, i) => ({ id: 'mock-' + i, created_at: new Date().toISOString(), pass: p.pass, day: p.day, team_name: p.team_name, amount: 299, leader: me, registration_members: [{ profiles: me }] }));
      }
      return single ? null : [];
    };
    // Event edits (and the footer's social links) are kept in this browser, so they can be tried out.
    const OV_KEY = 'optimus27.mock.overrides';
    const readOv = (): Record<string, Record<string, unknown>> => { try { return JSON.parse(localStorage.getItem(OV_KEY) ?? '{}'); } catch { return {}; } };
    let write: (() => void) | null = null;
    const builder: Record<string, unknown> = {};
    for (const m of ['select', 'order', 'returns', 'is', 'insert', 'update']) builder[m] = () => builder;
    builder.upsert = (row: { id: string; data: Record<string, unknown> }) => {
      if (table === 'event_overrides') write = () => localStorage.setItem(OV_KEY, JSON.stringify({ ...readOv(), [row.id]: row.data }));
      return builder;
    };
    // Announcements too, newest first.
    const AN_KEY = 'optimus27.mock.announcements';
    type An = { id: string; message: string; active: boolean; created_at: string };
    const readAn = (): An[] => { try { return JSON.parse(localStorage.getItem(AN_KEY) ?? '[]'); } catch { return []; } };
    const saveAn = (rows: An[]) => localStorage.setItem(AN_KEY, JSON.stringify(rows));
    let anChange: Partial<An> | 'delete' | null = null;
    if (table === 'announcements') {
      builder.insert = (row: { message: string; active: boolean }) => {
        write = () => saveAn([{ id: crypto.randomUUID(), message: row.message, active: row.active, created_at: new Date().toISOString() }, ...readAn()]);
        return builder;
      };
      builder.update = (patch: Partial<An>) => { anChange = patch; write = () => {}; return builder; };
    }
    builder.delete = () => {
      if (table === 'event_overrides') write = () => {};
      if (table === 'announcements') { anChange = 'delete'; write = () => {}; }
      return builder;
    };
    builder.eq = (col: string, val: string) => {
      if (table === 'event_overrides' && write && col === 'id') write = () => { const o = readOv(); delete o[val]; localStorage.setItem(OV_KEY, JSON.stringify(o)); };
      if (table === 'announcements' && anChange && col === 'id') {
        const change = anChange;
        write = () => saveAn(change === 'delete' ? readAn().filter((a) => a.id !== val) : readAn().map((a) => (a.id === val ? { ...a, ...change } : a)));
      }
      return builder;
    };
    builder.maybeSingle = () => { single = true; return builder; };
    builder.then = (res: (v: unknown) => unknown) => {
      if (write) { write(); return Promise.resolve(ok(null)).then(res); }
      if (table === 'event_overrides') return Promise.resolve(ok(Object.entries(readOv()).map(([id, data]) => ({ id, data })))).then(res);
      if (table === 'announcements') return Promise.resolve(ok(readAn())).then(res);
      return Promise.resolve(ok(result())).then(res);
    };
    return builder;
  };

  const auth = {
    onAuthStateChange: (cb: (e: string, session: { user: State['user'] } | null) => void) => {
      listeners.add(cb);
      setTimeout(() => cb('INITIAL_SESSION', s.user ? { user: s.user } : null), 0);
      return { data: { subscription: { unsubscribe: () => listeners.delete(cb) } } };
    },
    getSession: async () => ({ data: { session: s.user ? { user: s.user } : null }, error: null }),
    signInWithOAuth: async () => {
      // No Google on the dev server: a stand-in for Google's account chooser, so you pick who signs in.
      const email = await chooseAccount();
      if (!email) return { error: { message: 'Sign-in cancelled.' } };
      s.user = { id: 'mock-' + email, email };
      save(); emit();
      return { error: null };
    },
    signOut: async () => { s = { user: null, profile: s.profile, passes: s.passes, events: s.events, entry: s.entry }; save(); emit(); return { error: null }; }
  };

  return { rpc, from, auth } as never;
};
