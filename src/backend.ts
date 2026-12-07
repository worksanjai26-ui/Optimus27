/* ------------------------------------------------------------------ *
 *  Backend calls (Google sign-in, profiles, registration, QR, attendance, admin data).
 *
 *  Anything that must be trustworthy is a Postgres function in supabase/schema.sql: issuing
 *  an Optimus ID, checking teammates, creating a registration, signing a QR, recording a scan.
 *  The browser can only read its own rows; everything else is refused by row-level security.
 *  The admin list below is just a hint for the UI: the database checks the signed-in Google
 *  account again on every request.
 * ------------------------------------------------------------------ */
import { BACKEND_ENABLED, getClient, rememberReturnHash, setRemember } from './supabase';
import type { Profile, MemberCheck } from './identity';
import type { Registration, Announcement, Overrides } from './adminData';
import type { MyPassData } from './schedule';

export { BACKEND_ENABLED };
// Who is an admin is decided by the database (the staff list), managed from the admin panel's Permissions tab.
export type AuthUser = { uid: string; email: string; displayName: string };

/* ---------------------------- Google sign-in --------------------------- */
type RawUser = { id: string; email?: string | null; user_metadata?: { full_name?: string; name?: string } };
const toUser = (u: RawUser | null | undefined): AuthUser | null =>
  u ? { uid: u.id, email: (u.email ?? '').toLowerCase(), displayName: u.user_metadata?.full_name ?? u.user_metadata?.name ?? '' } : null;

/** Calls back with the signed-in Google user (or null) now and whenever it changes. Returns an unsubscribe. */
export const watchUser = (cb: (u: AuthUser | null) => void): (() => void) => {
  if (!BACKEND_ENABLED) { cb(null); return () => {}; }
  let off = () => {};
  let stopped = false;
  getClient().then((sb) => {
    if (stopped) return;
    // The callback must not call back into Supabase synchronously, so hand the user over on the next tick.
    const { data } = sb.auth.onAuthStateChange((_event, session) => { setTimeout(() => { if (!stopped) cb(toUser(session?.user)); }, 0); });
    off = () => data.subscription.unsubscribe();
  }, () => cb(null));
  return () => { stopped = true; off(); };
};

export const signInWithGoogle = async (remember = true) => {
  const sb = await getClient();
  setRemember(remember);
  rememberReturnHash();
  // A full-page sign-in works on every phone browser (popups are often blocked). Google returns to the site root.
  const { error } = await sb.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo: window.location.origin + window.location.pathname, queryParams: { prompt: 'select_account' } }
  });
  if (error) throw error;
};

export const signOutUser = async () => {
  clearLocalSession();
  const sb = await getClient();
  await sb.auth.signOut();
};

/* ------------- what the device remembers until sign-out ------------- */
// The last profile and QR image, so My Pass opens instantly and does not vanish on a bad connection.
// Both are removed on sign-out (or when the session turns out to be gone).
const PROFILE_KEY = 'optimus27.profileCache';
const QR_KEY = 'optimus27.qrCache';
const readKey = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const writeKey = (k: string, v: string | null) => {
  try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* storage blocked */ }
};
export const cachedProfile = (): Profile | null => {
  try { const v = readKey(PROFILE_KEY); return v ? (JSON.parse(v) as Profile) : null; } catch { return null; }
};
export const cacheProfile = (p: Profile | null) => writeKey(PROFILE_KEY, p ? JSON.stringify(p) : null);
export const cachedQr = () => readKey(QR_KEY) ?? '';
export const cacheQr = (url: string | null) => writeKey(QR_KEY, url);
export const clearLocalSession = () => { writeKey(PROFILE_KEY, null); writeKey(QR_KEY, null); };

/* ------------------------------- errors -------------------------------- */
/** A readable message from a failed backend call. Messages we raise ourselves in SQL are safe to show as they are. */
export const backendError = (e: unknown): string => {
  const err = e as { code?: string; message?: string; status?: number };
  if (err?.code === 'P0001' && err.message) return err.message;           // raise exception '...'
  if (err?.code === '42501' || err?.status === 401 || err?.status === 403) return 'Please sign in with Google first.';
  if (/failed to fetch|network/i.test(err?.message ?? '')) return 'Cannot reach the server. Check your connection and try again.';
  // The server does not have this feature yet: supabase/schema.sql has not been re-run since it was added.
  if (err?.code === 'PGRST202' || err?.code === '42883' || err?.code === '42P01' || /could not find the function|does not exist/i.test(err?.message ?? '')) {
    return 'This is not switched on on the server yet. Please try again later.';
  }
  return 'Something went wrong. Please try again.';
};

const rpc = async <T>(fn: string, args?: Record<string, unknown>): Promise<T> => {
  const sb = await getClient();
  const { data, error } = await sb.rpc(fn, args);
  if (error) throw error;
  return data as T;
};
const table = async () => (await getClient());
const must = <T>(r: { data: T | null; error: unknown }): T => {
  if (r.error) throw r.error;
  return r.data as T;
};

/* ------------------------------ participants --------------------------- */
type RemoteProfile = { optimus_id: string; name: string; email: string; phone: string; college: string; created_at: string };
const toProfile = (p: RemoteProfile): Profile => ({
  id: p.optimus_id, name: p.name, email: p.email, phone: p.phone, college: p.college, created_at: p.created_at
});

/** The signed-in user's own profile (row-level security lets a person read only their own), or null if none yet. */
export const fetchMyProfile = async (uid: string): Promise<Profile | null> => {
  const sb = await table();
  const row = must(await sb.from('profiles').select('optimus_id,name,email,phone,college,created_at').eq('user_id', uid).maybeSingle<RemoteProfile>());
  return row ? toProfile(row) : null;
};

/** First sign-in: the server issues the Optimus ID (nobody can pick or forge one). */
export const createMyProfile = async (data: { name: string; phone: string; college: string }): Promise<Profile> =>
  toProfile(await rpc<RemoteProfile>('issue_optimus_id', { p_name: data.name, p_phone: data.phone, p_college: data.college }));

export type MemberInput = { id: string; name: string };

/** Checks teammates on the server: 'ok', or why not. Never reveals anyone's details. */
export const checkTeamMembers = (pass: string, members: MemberInput[]): Promise<MemberCheck[]> =>
  rpc<MemberCheck[]>('check_members', { p_pass: pass, p_members: members });

export const submitRegistration = (data: { pass: string; day: number | null; teamName: string | null; members: MemberInput[]; events: string[] }) =>
  rpc<{ id: string; amount: number }>('submit_registration', {
    p_pass: data.pass, p_day: data.day, p_team_name: data.teamName, p_members: data.members, p_events: data.events
  });

/* --------------------------- My Pass and the QR ------------------------- */
type RemotePass = {
  events: { event_id: string; day: number; attended: boolean }[];
  entry_days: number[];
  passes: { pass: string; day: number | null; team_name: string | null }[];
};
export const fetchMyPass = async (): Promise<MyPassData> => {
  const r = await rpc<RemotePass>('my_pass');
  return {
    events: r.events.map((e) => ({ eventId: e.event_id, day: e.day, attended: e.attended })),
    entryDays: r.entry_days,
    passes: r.passes.map((p) => ({ pass: p.pass, day: p.day, teamName: p.team_name }))
  };
};

/** The person's signed QR payload: one permanent code for the gate and every booked event. */
export const fetchQrToken = () => rpc<string>('qr_token');

/* -------------------------------- scanning ----------------------------- */
// 'scanner' = a participant an admin allowed into the attendance portal by Optimus ID (every event, never the admin panel).
export type StaffInfo = { role: 'admin' | 'coordinator' | 'gate' | 'scanner'; eventIds: string[] };
export type MyAccess = { admin: boolean; superAdmin: boolean; scanner: boolean; staff: StaffInfo | null };
/** What the signed-in person may open, decided on the server. */
export const fetchMyAccess = async (): Promise<MyAccess> => {
  try {
    const r = await rpc<{ admin: boolean; super: boolean; scanner: boolean; role: StaffInfo['role'] | null; event_ids: string[] }>('my_access');
    return { admin: r.admin, superAdmin: !!r.super, scanner: r.scanner, staff: r.role ? { role: r.role, eventIds: r.event_ids } : null };
  } catch (e) {
    // The site went live before supabase/schema.sql was re-run, so my_access does not exist yet: fall back to
    // the staff list (as before this function existed) instead of locking every admin and scanner out.
    const code = (e as { code?: string })?.code;
    if (code !== 'PGRST202' && code !== '42883') throw e;
    const sb = await table();
    const { data: s } = await sb.auth.getSession();
    const email = s.session?.user?.email?.toLowerCase() ?? '';
    const row = must(await sb.from('staff').select('role,event_ids').eq('email', email).maybeSingle<{ role: StaffInfo['role']; event_ids: string[] }>());
    return { admin: row?.role === 'admin', superAdmin: false, scanner: false, staff: row ? { role: row.role, eventIds: row.event_ids } : null };
  }
};
/** The signed-in person's scanning role, or null if they may not use the attendance portal. */
export const fetchMyStaff = async (): Promise<StaffInfo | null> => (await fetchMyAccess()).staff;

/* ------------------- attendance-portal access (admin) ------------------ */
export type ScannerGrant = { optimus_id: string; name: string; email: string; college: string; granted_by: string; granted_at: string };
export const adminListScanners = () => rpc<ScannerGrant[]>('admin_list_scanners');
export const adminGrantScanner = (optimusId: string) => rpc<{ optimus_id: string; name: string }>('admin_grant_scanner', { p_optimus_id: optimusId });
export const adminRevokeScanner = (optimusId: string) => rpc<{ ok: true }>('admin_revoke_scanner', { p_optimus_id: optimusId });

/* ------------------------------ certificates --------------------------- */
// No sign-in needed: the server checks that the Optimus ID and name belong to the same person, then
// lists the events of the passes they hold (exclusive: all but the hackathon; hackathon: the hackathon;
// one-day / two-day: the events they chose). The events come only once the feedback form is sent.
export type CertificateClaim = {
  optimus_id: string; name: string; passes: string[];
  feedback_done: boolean;
  events: { event_id: string; title: string; day: number }[];
};
export const claimCertificates = (optimusId: string, name: string) =>
  rpc<CertificateClaim>('claim_certificates', { p_optimus_id: optimusId, p_name: name });

export type FeedbackAnswers = { rating: number; bestEvent: string; liked: string; improve: string; recommend: 'yes' | 'maybe' | 'no' };
/** Sends the feedback form (checked against the ID and name again) and returns the certificate claim. */
export const submitFeedback = (optimusId: string, name: string, f: FeedbackAnswers) =>
  rpc<CertificateClaim>('submit_feedback', {
    p_optimus_id: optimusId, p_name: name, p_rating: f.rating, p_best_event: f.bestEvent,
    p_liked: f.liked, p_improve: f.improve, p_recommend: f.recommend
  });

export type FeedbackRow = {
  optimus_id: string; name: string; email: string; college: string; passes: string[]; events: string[];
  rating: number; best_event: string | null; liked: string; improve: string; recommend: 'yes' | 'maybe' | 'no'; created_at: string;
};
export const adminListFeedback = () => rpc<FeedbackRow[]>('admin_list_feedback');

/* -------------------------- accommodation survey ------------------------ */
// No sign-in: the Optimus ID and name are checked like for certificates. One answer per participant; sending it
// again changes it.
export type StayNight = 'feb4' | 'feb5' | 'feb6';
export type StayAnswer = { need: boolean; nights: StayNight[]; room: 'men' | 'women' | null; updated_at: string };
export type StayStatus = { optimus_id: string; name: string; answer: StayAnswer | null };
export const stayAnswer = (optimusId: string, name: string) =>
  rpc<StayStatus>('stay_answer', { p_optimus_id: optimusId, p_name: name });
export const submitStaySurvey = (optimusId: string, name: string, need: boolean, nights: StayNight[], room: 'men' | 'women' | null) =>
  rpc<StayStatus>('submit_stay_survey', { p_optimus_id: optimusId, p_name: name, p_need: need, p_nights: nights, p_room: room });
export type StayRow = {
  optimus_id: string; name: string; phone: string; email: string; college: string;
  need: boolean; nights: StayNight[]; room: 'men' | 'women' | null; passes: string[]; updated_at: string;
};
export const adminListStay = () => rpc<StayRow[]>('admin_list_stay');

// Food survey: who will take the hackathon food token (only for counting). Same ID + name check.
export type FoodStatus = { optimus_id: string; name: string; answer: { need: boolean; updated_at: string } | null };
export const foodAnswer = (optimusId: string, name: string) => rpc<FoodStatus>('food_answer', { p_optimus_id: optimusId, p_name: name });
export const submitFoodSurvey = (optimusId: string, name: string, need: boolean) =>
  rpc<FoodStatus>('submit_food_survey', { p_optimus_id: optimusId, p_name: name, p_need: need });
export type FoodRow = { optimus_id: string; name: string; phone: string; email: string; college: string; need: boolean; passes: string[]; updated_at: string };
export const adminListFood = () => rpc<FoodRow[]>('admin_list_food');

/* --------------------------- site switches ----------------------------- */
// Maintenance mode and closing registrations, set by admins; everyone can read them.
export type SiteStatus = { maintenance: boolean; registrations_open: boolean };
export const fetchSiteStatus = () => rpc<SiteStatus>('site_status');
export const adminSetSiteFlag = (flag: 'maintenance' | 'registrations_closed', on: boolean) =>
  rpc<SiteStatus>('admin_set_site_flag', { p_flag: flag, p_on: on });

/* ------------------------------ gallery -------------------------------- */
// The grid loads small previews only; a photo's large version is fetched when a visitor opens it.
export type GalleryItem = { id: string; thumb: string; caption: string; tag: string };
export const fetchGallery = () => rpc<GalleryItem[]>('gallery_list');
export const fetchGalleryPhoto = (id: string) => rpc<string | null>('gallery_photo', { p_id: id });
export const adminGalleryAdd = (thumb: string, image: string, caption: string, tag: string) =>
  rpc<{ id: string }>('admin_gallery_add', { p_thumb: thumb, p_image: image, p_caption: caption, p_tag: tag });
export const adminGalleryUpdate = (id: string, caption: string, tag: string) =>
  rpc<{ ok: true }>('admin_gallery_update', { p_id: id, p_caption: caption, p_tag: tag });
export const adminGalleryReorder = (ids: string[]) => rpc<{ ok: true }>('admin_gallery_reorder', { p_ids: ids });
export const adminGalleryDelete = (id: string) => rpc<{ ok: true }>('admin_gallery_delete', { p_id: id });

/** The certificate design uploaded for an event, or null when there is none (the built-in design is used). */
export type CertificateTemplateRow = { event_id: string; image: string; layout: unknown; updated_at: string };
export const fetchCertificateTemplate = (eventId: string) =>
  rpc<CertificateTemplateRow | null>('certificate_template', { p_event_id: eventId });
/** Which events have a design (no images). */
export const adminCertificateTemplates = () =>
  rpc<{ event_id: string; updated_at: string; updated_by: string | null }[]>('admin_certificate_templates');
export const adminSaveCertificateTemplate = (eventId: string, image: string, layout: unknown) =>
  rpc<{ ok: true }>('admin_save_certificate_template', { p_event_id: eventId, p_image: image, p_layout: layout });
export const adminDeleteCertificateTemplate = (eventId: string) =>
  rpc<{ ok: true }>('admin_delete_certificate_template', { p_event_id: eventId });

/* ------------------------------ admins (admin) ------------------------- */
export type AdminEntry = { email: string; optimus_id: string | null; name: string | null; me: boolean; super: boolean };
export const adminListAdmins = () => rpc<AdminEntry[]>('admin_list_admins');
/** `who` is an Optimus ID or a Google e-mail. */
export const adminAddAdmin = (who: string) => rpc<{ email: string; optimus_id: string | null; name: string | null }>('admin_add_admin', { p_who: who });
export const adminRemoveAdmin = (email: string) => rpc<{ ok: true }>('admin_remove_admin', { p_email: email });

export type ScanResult = {
  status: 'marked' | 'already' | 'not-registered' | 'wrong-day' | 'no-gate-entry';
  optimus_id: string; name: string; college: string; manual: boolean; day: number;
  event_id?: string; event_title?: string; event_day?: number;
  at?: string; attendance_id?: string; warnings?: string[]; registered?: string[];
};
export const scanCode = (code: string, mode: 'entry' | 'event', eventId: string | null, day: number) =>
  rpc<ScanResult>('scan', { p_code: code, p_mode: mode, p_event_id: eventId, p_day: day });
export const undoScan = (attendanceId: string) => rpc<{ ok: true }>('undo_scan', { p_attendance_id: attendanceId });

/** Step one of a scan: who is this and what are they booked for? Records nothing. */
export type Lookup = {
  optimus_id: string; name: string; college: string; manual: boolean;
  events: { event_id: string; title: string; day: number; attended: boolean }[];
  entry_days: number[];
};
export const lookupParticipant = (code: string) => rpc<Lookup>('lookup_participant', { p_code: code });

/** The YES button. `viaQr` is false when the coordinator typed the ID, so the record is flagged manual. */
export const markPresent = (optimusId: string, mode: 'entry' | 'event', eventId: string | null, day: number, viaQr: boolean) =>
  rpc<ScanResult>('scan', { p_code: optimusId, p_mode: mode, p_event_id: eventId, p_day: day, p_manual: !viaQr });
/** The NO button: no attendance (takes back a mark if there was one). */
export const markAbsent = (optimusId: string, mode: 'entry' | 'event', eventId: string | null, day: number) =>
  rpc<{ status: 'unmarked' | 'none' }>('unmark_attendance', { p_optimus_id: optimusId, p_mode: mode, p_event_id: eventId, p_day: day });

/* ------------------------------- admin data ---------------------------- */
type Person = { optimus_id: string; name: string };
type RemoteRegistration = {
  id: string; created_at: string; pass: string; day: number | null; team_name: string | null; amount: number;
  leader: (Person & { email: string; phone: string; college: string }) | null;
  registration_members: { profiles: Person | null }[];
};
const fromRemote = (r: RemoteRegistration): Registration => {
  const others = r.registration_members
    .map((m) => m.profiles)
    .filter((p): p is Person => !!p && p.optimus_id !== r.leader?.optimus_id)
    .sort((a, b) => a.optimus_id.localeCompare(b.optimus_id));
  return {
    id: r.id, created_at: r.created_at, pass: r.pass, day: r.day, team_name: r.team_name,
    leader_name: r.leader ? `${r.leader.name} (${r.leader.optimus_id})` : '',
    members: others.map((p) => `${p.name} (${p.optimus_id})`),
    email: r.leader?.email ?? '', phone: r.leader?.phone ?? '', college: r.leader?.college ?? '', amount: r.amount
  };
};

export const adminListRegistrations = async (): Promise<Registration[]> => {
  const sb = await table();
  const rows = must(await sb.from('registrations')
    .select('id,created_at,pass,day,team_name,amount,leader:profiles!leader_id(optimus_id,name,email,phone,college),registration_members(profiles(optimus_id,name))')
    .order('created_at', { ascending: false }).returns<RemoteRegistration[]>());
  return rows.map(fromRemote);
};

export const adminListProfiles = async (): Promise<Profile[]> => {
  const sb = await table();
  return must(await sb.from('profiles').select('optimus_id,name,email,phone,college,created_at').order('created_at', { ascending: true }).returns<RemoteProfile[]>()).map(toProfile);
};

export type AttendanceRow = {
  optimusId: string; name: string; college: string; kind: 'entry' | 'event'; eventId: string | null; day: number;
  at: string; by: string; manual: boolean;
};
/** Every recorded scan (undone ones are left out). */
export const adminListAttendance = async (): Promise<AttendanceRow[]> => {
  const sb = await table();
  type Raw = { kind: 'entry' | 'event'; event_id: string | null; day: number; scanned_at: string; scanned_by: string; manual: boolean; profiles: { optimus_id: string; name: string; college: string } | null };
  const rows = must(await sb.from('attendance')
    .select('kind,event_id,day,scanned_at,scanned_by,manual,profiles(optimus_id,name,college)')
    .is('voided_at', null).order('scanned_at', { ascending: true }).returns<Raw[]>());
  return rows.map((a) => ({
    optimusId: a.profiles?.optimus_id ?? '', name: a.profiles?.name ?? '', college: a.profiles?.college ?? '',
    kind: a.kind, eventId: a.event_id, day: a.day, at: a.scanned_at, by: a.scanned_by, manual: a.manual
  }));
};

export const adminDeleteRegistration = (id: string) => rpc<{ ok: true }>('admin_delete_registration', { p_id: id });

/* --------------------- announcements and event edits ------------------- */
// Public to read (the site shows them to everyone), admin-only to change (row-level security).
export const remoteAnnouncements = async (): Promise<Announcement[]> => {
  const sb = await table();
  return must(await sb.from('announcements').select('id,message,active,created_at').order('created_at', { ascending: false }).returns<Announcement[]>());
};
export const remoteAddAnnouncement = async (message: string) => {
  const sb = await table();
  must(await sb.from('announcements').insert({ message, active: true }));
};
export const remoteSetAnnouncementActive = async (id: string, active: boolean) => {
  const sb = await table();
  must(await sb.from('announcements').update({ active }).eq('id', id));
};
export const remoteDeleteAnnouncement = async (id: string) => {
  const sb = await table();
  must(await sb.from('announcements').delete().eq('id', id));
};

export const remoteOverrides = async (): Promise<Overrides> => {
  const sb = await table();
  const rows = must(await sb.from('event_overrides').select('id,data').returns<{ id: string; data: Record<string, unknown> }[]>());
  return Object.fromEntries(rows.map((r) => [r.id, r.data]));
};
export const remoteSaveOverride = async (id: string, data: Record<string, unknown>) => {
  const sb = await table();
  must(await sb.from('event_overrides').upsert({ id, data }));
};
export const remoteDeleteOverride = async (id: string) => {
  const sb = await table();
  must(await sb.from('event_overrides').delete().eq('id', id));
};
