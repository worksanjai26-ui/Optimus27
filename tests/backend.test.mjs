// Runs supabase/schema.sql in an in-process Postgres (PGlite) and checks the rules that matter:
// access control, one place per person per event, pass limits, QR scanning and attendance.
// Supabase's own pieces (the auth schema, the anon / authenticated roles) are stood in for below.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';

const db = new PGlite({ extensions: { pgcrypto } });

const SHIM = `
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(auth.jwt() ->> 'sub', '')::uuid $$;
  create schema extensions;
  create role anon nologin; create role authenticated nologin;
  grant usage on schema public, auth, extensions to anon, authenticated;
  -- no default privileges: like a new Supabase project, the schema must grant table access itself
`;

const users = {};
let n = 0;
const addUser = async (key, email) => {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
  await db.query('insert into auth.users (id) values ($1)', [id]);
  users[key] = { id, email };
};

// Runs a query as a signed-in Supabase user (or as nobody when `who` is null).
const as = async (who, sql, params = []) => {
  await db.exec('reset role');
  if (who) {
    const u = users[who];
    await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: u.id, email: u.email, role: 'authenticated' })]);
    await db.exec('set role authenticated');
  } else {
    await db.exec(`select set_config('request.jwt.claims', '', false)`);
    await db.exec('set role anon');
  }
  try {
    return (await db.query(sql, params)).rows;
  } finally {
    await db.exec('reset role');
  }
};
const rpc = async (who, fn, ...args) => {
  const ph = args.map((_, i) => `$${i + 1}`).join(', ');
  const rows = await as(who, `select public.${fn}(${ph}) as r`, args);
  return rows[0].r;
};
const fails = (promise, re) => assert.rejects(promise, re);

before(async () => {
  await db.exec(SHIM);
  await db.exec(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  await db.exec(`insert into public.staff values
    ('gate@kpr.test', 'gate', '{}'),
    ('quiz@kpr.test', 'coordinator', '{quiz-fun}'),
    ('hack@kpr.test', 'coordinator', '{hackathon}')`);
  for (const [k, e] of [['asha', 'asha@x.test'], ['ben', 'ben@x.test'], ['cara', 'cara@x.test'], ['dev', 'dev@x.test'], ['eli', 'eli@x.test'],
    ['admin', 'srsanthosh7117@gmail.com'], ['gate', 'gate@kpr.test'], ['quiz', 'quiz@kpr.test'], ['hack', 'hack@kpr.test'], ['rando', 'rando@x.test']]) {
    await addUser(k, e);
  }
  for (const [k, name] of [['asha', 'ASHA R'], ['ben', 'BEN K'], ['cara', 'CARA S'], ['dev', 'DEV P'], ['eli', 'ELI M']]) {
    await rpc(k, 'issue_optimus_id', name, '9876543210', 'KPR');
  }
});

const idOf = async (k) => (await as('admin', 'select optimus_id from public.profiles where user_id = $1', [users[k].id]))[0].optimus_id;

test('Optimus IDs are random 1001-9999, issued once, never shared, and names must be capitals', async () => {
  const ids = await Promise.all(['asha', 'ben', 'cara', 'dev', 'eli'].map(idOf));
  for (const id of ids) {
    assert.match(id, /^OPT27-\d{4}$/);
    const n = Number(id.slice(6));
    assert.ok(n >= 1001 && n <= 9999, id);
  }
  assert.equal(new Set(ids).size, ids.length);
  // asking again keeps the same ID
  assert.equal((await rpc('asha', 'issue_optimus_id', 'SOMEONE ELSE', '1234567', 'X')).optimus_id, ids[0]);
  await addUser('zed', 'zed@x.test');
  await fails(rpc('zed', 'issue_optimus_id', 'lower case', '9876543210', 'KPR'), /CAPITAL/);
  await fails(rpc('zed', 'issue_optimus_id', 'ZED Z', '12', 'KPR'), /mobile number/);   // phone: 10 digits (or +91 and 10)
  await fails(as(null, `select public.issue_optimus_id('A','1','K')`), /permission denied/);   // signed-out callers cannot call it
});

test('a number is reused only after its participant is deleted; when all are taken, sign-up stops', async () => {
  // fill every free number with placeholder participants, leaving exactly one: 5000
  await db.exec(`
    insert into auth.users (id) select gen_random_uuid() from generate_series(1, 9000);
    with free as (
      select n, row_number() over () as r from generate_series(1001, 9999) n
      where n <> 5000 and not exists (select 1 from public.profiles where optimus_id = 'OPT27-' || n)),
    spare as (
      select u.id, row_number() over () as r from auth.users u where not exists (select 1 from public.profiles p where p.user_id = u.id))
    insert into public.profiles (user_id, optimus_id, name, email, phone, college)
    select s.id, 'OPT27-' || f.n, 'FILLER', 'filler@x.test', '0000000', 'X' from free f join spare s using (r);`);
  await addUser('last', 'last@x.test');
  assert.equal((await rpc('last', 'issue_optimus_id', 'LAST ONE', '9876543210', 'KPR')).optimus_id, 'OPT27-5000');
  await addUser('late', 'late@x.test');
  await fails(rpc('late', 'issue_optimus_id', 'TOO LATE', '9876543210', 'KPR'), /All Optimus IDs are taken/);

  // deleting a participant frees their number for the next person
  const freed = (await db.query(`select optimus_id from public.profiles where name = 'FILLER' limit 1`)).rows[0].optimus_id;
  await db.query(`delete from public.profiles where optimus_id = $1`, [freed]);
  assert.equal((await rpc('late', 'issue_optimus_id', 'TOO LATE', '9876543210', 'KPR')).optimus_id, freed);

  await db.exec(`delete from public.profiles where name in ('FILLER', 'LAST ONE', 'TOO LATE');
                 delete from auth.users u where not exists (select 1 from public.profiles p where p.user_id = u.id)
                   and u.id not in (${Object.values(users).map((u) => `'${u.id}'`).join(',')})`);
});

test('strangers see nothing; people see only their own rows; admins see all', async () => {
  assert.deepEqual(await as(null, 'select * from public.events limit 1').then((r) => r.length), 1);   // events are public
  await fails(as(null, 'select * from public.profiles'), /permission denied/);
  await fails(as(null, 'select * from public.attendance'), /permission denied/);
  await fails(as(null, 'select * from public.staff'), /permission denied/);
  assert.equal((await as('asha', 'select * from public.profiles')).length, 1);
  assert.equal((await as('admin', 'select * from public.profiles')).length, 5);
  await fails(as('asha', `update public.profiles set name = 'X'`), /permission denied/);
  await fails(as('asha', `insert into public.attendance (user_id, kind, day, scanned_by) values ($1, 'entry', 0, 'me')`, [users.asha.id]), /permission denied/);
  await fails(as('asha', 'select * from public.app_secrets'), /permission denied/);
  await fails(as('asha', 'select * from public.staff where email = $1', ['x']).then(() => as('asha', `insert into public.staff values ('asha@x.test','admin','{}')`)), /row-level security/);
});

test('hackathon: team of 3-4, names must match, one team per person', async () => {
  const [b, c] = [await idOf('ben'), await idOf('cara')];
  assert.deepEqual(await rpc('asha', 'check_members', 'hackathon', JSON.stringify([{ id: b, name: 'BEN K' }, { id: c, name: 'WRONG' }, { id: 'nope', name: '' }])),
    ['ok', 'name-mismatch', 'bad-format']);
  await fails(rpc('asha', 'submit_registration', 'hackathon', null, 'Solo', '[]', null), /3 or 4/);
  await fails(rpc('asha', 'submit_registration', 'hackathon', null, 'Duo', JSON.stringify([{ id: b, name: 'BEN K' }]), null), /3 or 4/);
  await fails(rpc('asha', 'submit_registration', 'hackathon', null, 'Bad', JSON.stringify([{ id: b, name: 'NOT BEN' }, { id: c, name: 'CARA S' }]), null), /do not match/);
  await fails(rpc('asha', 'submit_registration', 'hackathon', null, 'X', JSON.stringify([{ id: b, name: 'BEN K' }]), null), /team name/);
  const reg = await rpc('asha', 'submit_registration', 'hackathon', null, 'Cyber Knights', JSON.stringify([{ id: b, name: 'BEN K' }, { id: c, name: 'CARA S' }]), null);
  assert.equal(reg.amount, 1497);   // price is worked out on the server: 3 x 499
  assert.equal((await as('ben', 'select * from public.registrations')).length, 1);   // a member can see the team
  assert.equal((await as('dev', 'select * from public.registrations')).length, 0);
  // ben is already in a team: neither he nor anyone adding him can double-book
  assert.deepEqual(await rpc('dev', 'check_members', 'hackathon', JSON.stringify([{ id: b, name: 'BEN K' }])), ['busy']);
  await fails(rpc('dev', 'submit_registration', 'hackathon', null, 'Other', JSON.stringify([{ id: b, name: 'BEN K' }, { id: await idOf('eli'), name: 'ELI M' }]), null), /already in a team/);
  await fails(rpc('ben', 'submit_registration', 'hackathon', null, 'Again', JSON.stringify([{ id: await idOf('dev'), name: 'DEV P' }, { id: await idOf('eli'), name: 'ELI M' }]), null), /already in a team/);
  // every member is booked into the hackathon
  const mine = await rpc('cara', 'my_pass');
  assert.deepEqual(mine.events.map((e) => e.event_id), ['hackathon']);
});

test('one-day pass: pick events on your day, one of each kind', async () => {
  await fails(rpc('dev', 'submit_registration', 'oneday', 0, null, null, []), /Pick the events/);
  await fails(rpc('dev', 'submit_registration', 'oneday', null, null, null, ['poster']), /Choose your day/);
  await fails(rpc('dev', 'submit_registration', 'oneday', 0, null, null, ['paper']), /chosen day/);
  await fails(rpc('dev', 'submit_registration', 'oneday', 0, null, null, ['poster', 'presentation-4']), /at most 1 presentation/);
  await fails(rpc('dev', 'submit_registration', 'oneday', 0, null, null, ['hackathon']), /not available/);
  await fails(rpc('dev', 'submit_registration', 'oneday', 0, null, JSON.stringify([{ id: 'x', name: 'y' }]), ['poster']), /Only the hackathon/);
  const reg = await rpc('dev', 'submit_registration', 'oneday', 0, null, null, ['poster', 'workshop-core', 'quiz-fun']);
  assert.equal(reg.amount, 299);
  const mine = await rpc('dev', 'my_pass');
  assert.deepEqual(mine.events.map((e) => e.event_id).sort(), ['poster', 'quiz-fun', 'workshop-core']);
  await fails(rpc('dev', 'submit_registration', 'twoday', null, null, null, ['poster']), /already hold a fest pass/);
});

test('two-day pass: two of each kind; exclusive: everything but the hackathon', async () => {
  await fails(rpc('eli', 'submit_registration', 'twoday', null, null, null, ['poster', 'presentation-4', 'paper']), /at most 2 presentation/);
  // two-day: one of each kind per day (poster and presentation-4 are both on Feb 5; photography and quiz-fun too)
  await fails(rpc('eli', 'submit_registration', 'twoday', null, null, null, ['poster', 'presentation-4']), /one presentation event on each day/);
  await fails(rpc('eli', 'submit_registration', 'twoday', null, null, null, ['paper', 'photography', 'quiz-fun']), /one non-technical event on each day/);
  const two = await rpc('eli', 'submit_registration', 'twoday', null, null, null, ['poster', 'paper', 'gaming', 'quiz-fun', 'workshop-core', 'workshop-track-2']);
  assert.equal(two.amount, 399);
  await addUser('fay', 'fay@x.test');
  await rpc('fay', 'issue_optimus_id', 'FAY T', '9876543210', 'KPR');
  const ex = await rpc('fay', 'submit_registration', 'exclusive', null, null, null, null);
  assert.equal(ex.amount, 499);
  assert.equal((await rpc('fay', 'my_pass')).events.length, 9);   // every event but the hackathon (2 workshops)
});

test('admin delete frees the places again', async () => {
  const reg = (await as('admin', `select id from public.registrations where pass = 'hackathon'`))[0].id;
  await fails(rpc('asha', 'admin_delete_registration', reg), /Not allowed/);
  await rpc('admin', 'admin_delete_registration', reg);
  assert.deepEqual(await rpc('dev', 'check_members', 'hackathon', JSON.stringify([{ id: await idOf('ben'), name: 'BEN K' }])), ['ok']);
  // put the team back for the scanning tests below
  await rpc('asha', 'submit_registration', 'hackathon', null, 'Cyber Knights', JSON.stringify([{ id: await idOf('ben'), name: 'BEN K' }, { id: await idOf('cara'), name: 'CARA S' }]), null);
});

test('QR tokens: one permanent signed code, and the scan rules hold', async () => {
  const token = await rpc('dev', 'qr_token');
  const devId = await idOf('dev');
  // readable text: the pass, ID, name, college, passes and events, then a signature
  assert.match(token, new RegExp(`^OPTIMUS '27 PASS\\nID: ${devId}\\nNAME: DEV P\\nCOLLEGE: KPR\\nPASS: ONE-DAY PASS \\(FEB 5\\)\\nEVENTS: [^\\n]+\\nSIG: [0-9a-f]{20}$`));
  // the same QR every time: it never changes
  assert.equal(await rpc('dev', 'qr_token'), token);
  // it lists the events of the pass (dev booked Poster, AugmentX Workshop, IPL Auction)
  const evLine = token.split('\n').find((l) => l.startsWith('EVENTS: '));
  for (const title of ['Poster Presentation', 'AugmentX Workshop', 'IPL Auction']) assert.ok(evLine.includes(title), evLine);
  assert.match(await rpc('ben', 'qr_token'), /\nPASS: HACKATHON PASS\n/);
  // a camera may add carriage returns: still reads
  assert.equal((await rpc('gate', 'lookup_participant', token.replace(/\n/g, '\r\n'))).optimus_id, devId);

  // only staff can scan; coordinators only their own events
  await fails(rpc('rando', 'scan', token, 'entry', null, 0), /not on the staff list/);
  await fails(rpc('dev', 'scan', token, 'entry', null, 0), /not on the staff list/);
  await fails(rpc('quiz', 'scan', token, 'event', 'poster', 0), /not assigned/);

  // forged and expired codes are refused
  const swap = (from, to) => token.replace(from, to);
  await fails(rpc('gate', 'scan', token.replace(/SIG: [0-9a-f]{20}$/, 'SIG: ' + '0'.repeat(20)), 'entry', null, 0), /not valid/);
  await fails(rpc('gate', 'scan', swap(`ID: ${devId}`, 'ID: OPT27-1000'), 'entry', null, 0), /not valid/);
  await fails(rpc('gate', 'scan', swap('NAME: DEV P', 'NAME: SOMEONE ELSE'), 'entry', null, 0), /not valid/);
  await fails(rpc('gate', 'scan', swap('EVENTS: ', 'EVENTS: Gaming Arena, '), 'entry', null, 0), /not valid/);
  await fails(rpc('gate', 'scan', token.replace(/\nSIG: .*$/, ''), 'entry', null, 0), /Unreadable/);
  // QRs in the older format still scan (a saved copy on a phone)
  const v1 = (await db.query(`select 'OPTIMUS27|' || $1 || '|0|IP|' ||
      substr(encode(extensions.hmac($1 || '|0|IP', (select value from public.app_secrets where name = 'qr_key'), 'sha256'), 'hex'), 1, 20) as t`,
    [devId])).rows[0].t;
  assert.equal((await rpc('gate', 'lookup_participant', v1)).optimus_id, devId);
  const parts = v1.split('|');
  await fails(rpc('gate', 'scan', `${parts[0]}|${parts[1]}|${parts[2]}|${parts[3]}|${'0'.repeat(20)}`, 'entry', null, 0), /not valid/);
  await fails(rpc('gate', 'scan', `${parts[0]}|OPT27-1000|${parts[2]}|${parts[3]}|${parts[4]}`, 'entry', null, 0), /not valid/);
  // adding an event to the QR by hand breaks the signature
  await fails(rpc('gate', 'scan', `${parts[0]}|${parts[1]}|${parts[2]}|${parts[3]},GM|${parts[4]}`, 'entry', null, 0), /not valid/);
  const old = (await db.query(`select 'OPTIMUS27|' || $1 || '|' || (extract(epoch from now())::bigint - 5) || '||' ||
      substr(encode(extensions.hmac($1 || '|' || (extract(epoch from now())::bigint - 5) || '|', (select value from public.app_secrets where name = 'qr_key'), 'sha256'), 'hex'), 1, 20) as t`,
    [await idOf('dev')])).rows[0].t;
  await fails(rpc('gate', 'scan', old, 'entry', null, 0), /expired/);   // older QRs with a real expiry still expire
  // turning a permanent QR into some other expiry breaks the signature
  await fails(rpc('gate', 'scan', `${parts[0]}|${parts[1]}|9999999999|${parts[3]}|${parts[4]}`, 'entry', null, 0), /not valid/);

  // event scan before the gate: allowed, with a warning (require_gate is off)
  const first = await rpc('quiz', 'scan', token, 'event', 'quiz-fun', 0);
  assert.equal(first.status, 'marked');
  assert.deepEqual(first.warnings, ['no-gate-entry']);
  assert.equal((await rpc('quiz', 'scan', token, 'event', 'quiz-fun', 0)).status, 'already');

  // gate entry, twice
  assert.equal((await rpc('gate', 'scan', token, 'entry', null, 0)).status, 'marked');
  assert.equal((await rpc('gate', 'scan', token, 'entry', null, 0)).status, 'already');

  // an event the person never booked, and the wrong day
  assert.equal((await rpc('admin', 'scan', token, 'event', 'gaming', 0)).status, 'not-registered');
  const nr = await rpc('admin', 'scan', token, 'event', 'gaming', 0);
  assert.deepEqual(nr.registered.sort(), ['AugmentX Workshop', 'IPL Auction', 'Poster Presentation']);
  assert.equal((await rpc('admin', 'scan', token, 'event', 'poster', 1)).status, 'wrong-day');
  assert.equal((await rpc('admin', 'scan', token, 'event', 'poster', 0)).status, 'marked');

  // manual fallback by Optimus ID, flagged as manual
  const manual = await rpc('gate', 'scan', await idOf('asha'), 'entry', null, 0);
  assert.equal(manual.status, 'marked');
  assert.equal(manual.manual, true);

  // hackathon: scanned once, at the start, by its coordinator, for every member
  const bToken = await rpc('ben', 'qr_token');
  assert.equal((await rpc('hack', 'scan', bToken, 'event', 'hackathon', 0)).status, 'marked');
  assert.equal((await rpc('hack', 'scan', bToken, 'event', 'hackathon', 0)).status, 'already');
});

test('require_gate setting blocks event scans without gate entry', async () => {
  await db.exec(`update public.settings set value = 'true' where key = 'require_gate'`);
  const t = await rpc('asha', 'qr_token');
  // asha has gate entry (manual above) but is booked only into the hackathon (day 0)
  assert.equal((await rpc('hack', 'scan', t, 'event', 'hackathon', 0)).status, 'marked');
  const e = await rpc('eli', 'qr_token');
  assert.equal((await rpc('admin', 'scan', e, 'event', 'poster', 0)).status, 'no-gate-entry');
  await db.exec(`update public.settings set value = 'false' where key = 'require_gate'`);
});

test('attendance shows on My Pass, undo works, and certificates follow attendance', async () => {
  const mine = await rpc('dev', 'my_pass');
  const att = Object.fromEntries(mine.events.map((e) => [e.event_id, e.attended]));
  assert.deepEqual(att, { poster: true, 'quiz-fun': true, 'workshop-core': false });
  assert.deepEqual(mine.entry_days, [0]);

  const scanId = (await as('admin', `select id from public.attendance where kind = 'event' and event_id = 'poster'`))[0].id;
  await fails(rpc('dev', 'undo_scan', scanId), /not on the staff list/);
  await fails(rpc('quiz', 'undo_scan', scanId), /cannot undo/);
  await rpc('admin', 'undo_scan', scanId);
  assert.equal((await rpc('dev', 'my_pass')).events.find((e) => e.event_id === 'poster').attended, false);
  // ...and can be scanned again afterwards, leaving the voided row as a record
  const t = await rpc('dev', 'qr_token');
  assert.equal((await rpc('admin', 'scan', t, 'event', 'poster', 0)).status, 'marked');
  assert.equal((await as('admin', `select count(*)::int as c from public.attendance where event_id = 'poster'`))[0].c, 2);
});

test('attendance-portal access by Optimus ID: admin adds and removes it, and it never opens the admin panel', async () => {
  const eli = await idOf('eli');
  const t = await rpc('dev', 'qr_token');
  await fails(rpc('eli', 'lookup_participant', t), /not on the staff list/);
  assert.deepEqual(await rpc('eli', 'my_access'), { admin: false, super: false, scanner: false, role: null, event_ids: [] });

  // only admins can manage it; bad and unknown IDs, admins and duplicates are refused
  await fails(rpc('asha', 'admin_grant_scanner', eli), /Not allowed/);
  await fails(rpc('gate', 'admin_list_scanners'), /Not allowed/);
  await fails(rpc('admin', 'admin_grant_scanner', 'nope'), /valid Optimus ID/);
  await fails(rpc('admin', 'admin_grant_scanner', 'OPT27-99999'), /No participant/);
  await rpc('admin', 'issue_optimus_id', 'SANTHOSH S', '9876543210', 'KPR');
  await fails(rpc('admin', 'admin_grant_scanner', await idOf('admin')), /belongs to an admin/);
  assert.equal((await rpc('admin', 'admin_grant_scanner', eli.toLowerCase())).name, 'ELI M');
  await fails(rpc('admin', 'admin_grant_scanner', eli), /already has/);
  const list = await rpc('admin', 'admin_list_scanners');
  assert.deepEqual(list.map((g) => [g.optimus_id, g.granted_by]), [[eli, 'srsanthosh7117@gmail.com']]);

  // the participant can now scan gate entry and any event, but sees no admin data
  assert.deepEqual(await rpc('eli', 'my_access'), { admin: false, super: false, scanner: true, role: 'scanner', event_ids: [] });
  assert.equal((await rpc('eli', 'lookup_participant', t)).name, 'DEV P');
  assert.equal((await rpc('eli', 'scan', t, 'event', 'workshop-core', 0)).status, 'marked');
  assert.equal((await rpc('eli', 'unmark_attendance', await idOf('dev'), 'event', 'workshop-core', 0)).status, 'unmarked');
  assert.equal((await as('eli', 'select * from public.profiles')).length, 1);   // only their own
  assert.equal((await as('eli', 'select * from public.attendance')).length, 0);
  await fails(rpc('eli', 'admin_list_scanners'), /Not allowed/);
  await fails(rpc('eli', 'admin_grant_scanner', await idOf('asha')), /Not allowed/);

  // even an admin e-mail that somehow had portal access is not treated as an admin
  await db.exec(`insert into public.staff values ('eli@x.test', 'admin', '{}') on conflict (email) do update set role = 'admin'`);
  assert.equal((await rpc('eli', 'my_access')).admin, false);
  await fails(rpc('eli', 'admin_list_scanners'), /Not allowed/);
  await db.exec(`delete from public.staff where email = 'eli@x.test'`);

  // removing it takes the portal away again
  await fails(rpc('asha', 'admin_revoke_scanner', eli), /Not allowed/);
  await rpc('admin', 'admin_revoke_scanner', eli);
  await fails(rpc('admin', 'admin_revoke_scanner', eli), /does not have/);
  await fails(rpc('eli', 'lookup_participant', t), /not on the staff list/);
  assert.deepEqual(await rpc('admin', 'admin_list_scanners'), []);
  await fails(as('eli', 'select * from public.scanner_access'), /permission denied/);
});

test('admins add and remove admins; portal access and admin never mix', async () => {
  const ben = await idOf('ben');
  await fails(rpc('ben', 'admin_list_admins'), /Not allowed/);
  await fails(rpc('ben', 'admin_add_admin', 'ben@x.test'), /Not allowed/);
  assert.deepEqual((await rpc('admin', 'admin_list_admins')).map((a) => [a.email, a.me]),
    [['work.sanjai26@gmail.com', false], ['srsanthosh7117@gmail.com', true]]);

  // by Optimus ID: ben becomes an admin and can manage admins himself
  await fails(rpc('admin', 'admin_add_admin', 'hello'), /Optimus ID .* or a Google e-mail/);
  await fails(rpc('admin', 'admin_add_admin', 'OPT27-99999'), /No participant/);
  assert.equal((await rpc('admin', 'admin_add_admin', ben)).email, 'ben@x.test');
  await fails(rpc('admin', 'admin_add_admin', 'BEN@x.test'), /already an admin/);
  assert.equal((await rpc('ben', 'my_access')).admin, true);
  assert.equal((await as('ben', 'select * from public.profiles')).length > 1, true);   // sees everyone now
  assert.equal((await rpc('ben', 'admin_list_admins')).find((a) => a.email === 'ben@x.test').name, 'BEN K');

  // by e-mail, upgrading a gate volunteer; an admin cannot be given portal access, nor a portal user made admin
  await rpc('ben', 'admin_add_admin', 'gate@kpr.test');
  assert.equal((await as('admin', `select role from public.staff where email = 'gate@kpr.test'`))[0].role, 'admin');
  await fails(rpc('admin', 'admin_grant_scanner', ben), /belongs to an admin/);
  await rpc('admin', 'admin_grant_scanner', await idOf('cara'));
  await fails(rpc('admin', 'admin_add_admin', await idOf('cara')), /attendance-portal access/);
  await rpc('admin', 'admin_revoke_scanner', await idOf('cara'));

  // nobody removes themselves; removal is immediate
  await fails(rpc('ben', 'admin_remove_admin', 'ben@x.test'), /cannot remove yourself/);
  await fails(rpc('admin', 'admin_remove_admin', 'nobody@x.test'), /not an admin/);
  await rpc('ben', 'admin_remove_admin', 'gate@kpr.test');
  await rpc('admin', 'admin_remove_admin', 'BEN@x.test');
  assert.equal((await rpc('ben', 'my_access')).admin, false);
  await fails(rpc('ben', 'admin_list_admins'), /Not allowed/);
  await db.exec(`insert into public.staff values ('gate@kpr.test', 'gate', '{}')`);   // put the gate volunteer back
});

test('super admin: always an admin with every permission, and cannot be removed', async () => {
  await addUser('sanjai', 'work.sanjai26@gmail.com');
  const access = await rpc('sanjai', 'my_access');
  assert.deepEqual([access.admin, access.super, access.scanner, access.role], [true, true, false, 'admin']);
  assert.equal((await rpc('admin', 'my_access')).super, false);
  const list = await rpc('admin', 'admin_list_admins');
  assert.deepEqual([list[0].email, list[0].super], ['work.sanjai26@gmail.com', true]);   // listed first

  // nobody can remove the super admin, not even with a direct table delete
  await fails(rpc('admin', 'admin_remove_admin', 'work.sanjai26@gmail.com'), /super admin cannot be removed/);
  await fails(rpc('sanjai', 'admin_remove_admin', 'work.sanjai26@gmail.com'), /super admin cannot be removed/);
  await as('admin', `delete from public.staff where email = 'work.sanjai26@gmail.com'`);
  assert.equal((await rpc('sanjai', 'my_access')).admin, true);
  assert.equal((await as('sanjai', 'select * from public.profiles')).length > 1, true);
  await fails(as('sanjai', `update public.settings set value = 'x' where key = 'super_admin'`), /permission denied/);

  // every permission: manage admins and portal access, scan any event
  await rpc('sanjai', 'admin_add_admin', 'dev@x.test');
  await rpc('sanjai', 'admin_remove_admin', 'dev@x.test');
  await rpc('sanjai', 'issue_optimus_id', 'SANJAI S', '9876543210', 'KPR');
  await fails(rpc('admin', 'admin_grant_scanner', await idOf('sanjai')), /belongs to an admin/);
  const t = await rpc('dev', 'qr_token');
  assert.equal((await rpc('sanjai', 'lookup_participant', t)).name, 'DEV P');
  assert.equal((await rpc('sanjai', 'scan', t, 'event', 'gaming', 1)).status, 'not-registered');

  // running the schema again puts the super admin's row back, but not a removed ordinary admin
  const schema = readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  await db.exec(schema);
  assert.equal((await as('sanjai', `select role from public.staff where email = 'work.sanjai26@gmail.com'`))[0].role, 'admin');
  await rpc('sanjai', 'admin_remove_admin', 'srsanthosh7117@gmail.com');
  await db.exec(schema);
  assert.deepEqual((await rpc('sanjai', 'admin_list_admins')).map((a) => a.email), ['work.sanjai26@gmail.com']);
  await rpc('sanjai', 'admin_add_admin', 'srsanthosh7117@gmail.com');
});

test('coordinator flow: look up the QR, then YES or NO', async () => {
  const token = await rpc('dev', 'qr_token');
  // lookup records nothing and shows the booked events with their status
  const before = (await as('admin', `select count(*)::int as c from public.attendance`))[0].c;
  const found = await rpc('quiz', 'lookup_participant', token);
  assert.equal((await as('admin', `select count(*)::int as c from public.attendance`))[0].c, before);
  assert.equal(found.name, 'DEV P');
  assert.equal(found.manual, false);
  assert.deepEqual(found.events.map((e) => [e.event_id, e.attended]).sort(), [['poster', true], ['quiz-fun', true], ['workshop-core', false]]);
  await fails(rpc('dev', 'lookup_participant', token), /not on the staff list/);
  await fails(rpc('gate', 'lookup_participant', 'garbage'), /Unreadable/);
  assert.equal((await rpc('gate', 'lookup_participant', await idOf('dev'))).manual, true);   // typed ID

  // YES: the coordinator confirms using the ID from the lookup, and it still counts as a QR scan
  const yes = await rpc('admin', 'scan', found.optimus_id, 'event', 'workshop-core', 0, false);
  assert.equal(yes.status, 'marked');
  assert.equal(yes.manual, false);
  assert.equal((await rpc('dev', 'my_pass')).events.find((e) => e.event_id === 'workshop-core').attended, true);

  // NO: takes it back; doing it twice is harmless; the wrong coordinator cannot
  await fails(rpc('quiz', 'unmark_attendance', found.optimus_id, 'event', 'workshop-core', 0), /not assigned/);
  await fails(rpc('dev', 'unmark_attendance', found.optimus_id, 'entry', null, 0), /not on the staff list/);
  assert.equal((await rpc('admin', 'unmark_attendance', found.optimus_id, 'event', 'workshop-core', 0)).status, 'unmarked');
  assert.equal((await rpc('admin', 'unmark_attendance', found.optimus_id, 'event', 'workshop-core', 0)).status, 'none');
  assert.equal((await rpc('dev', 'my_pass')).events.find((e) => e.event_id === 'workshop-core').attended, false);
  // other events of the same person are untouched
  assert.equal((await rpc('dev', 'my_pass')).events.find((e) => e.event_id === 'quiz-fun').attended, true);
});

test('certificates: ID and name must match, feedback comes first, and the events follow the passes held', async () => {
  const claim = (id, name, who = null) => rpc(who, 'claim_certificates', id, name);
  const feedback = (id, name, who = null, best = 'paper') => rpc(who, 'submit_feedback', id, name, 5, best, 'The workshops', 'More food stalls', 'yes');
  const ids = (r) => r.events.map((e) => e.event_id).sort();

  // closed until Feb 7, 2027 (India time) for participants; admins can try it early
  assert.equal((await db.query(`select value from public.settings where key = 'certificates_open_at'`)).rows[0].value, '2027-02-07 00:00:00+05:30');
  await fails(claim(await idOf('dev'), 'DEV P'), /open after the fest, on Feb 7/);
  await fails(claim(await idOf('dev'), 'DEV P', 'dev'), /open after the fest, on Feb 7/);
  await fails(feedback(await idOf('dev'), 'DEV P'), /open after the fest, on Feb 7/);
  assert.equal((await claim(await idOf('dev'), 'DEV P', 'admin')).name, 'DEV P');
  // the rest of this test runs as if it were after the fest
  await db.exec(`update public.settings set value = '2020-01-01 00:00:00+05:30' where key = 'certificates_open_at'`);

  // anyone can claim without signing in, but the ID and name must belong to the same person
  await fails(claim('nope', 'DEV P'), /valid Optimus ID/);
  await fails(claim(await idOf('dev'), 'dev p'), /CAPITAL/);
  await fails(claim(await idOf('dev'), 'BEN K'), /do not belong to the same participant/);
  await fails(claim('OPT27-0999', 'DEV P'), /do not belong to the same participant/);
  await fails(feedback(await idOf('dev'), 'BEN K'), /do not belong to the same participant/);

  // details verified, but no certificates until the feedback form is sent
  const before = await claim(await idOf('dev'), '  dev p '.toUpperCase());
  assert.equal(before.name, 'DEV P');
  assert.deepEqual(before.passes, ['oneday']);
  assert.equal(before.feedback_done, false);
  assert.deepEqual(before.events, []);

  // one-day pass: exactly the events chosen (attendance does not matter)
  const dev = await feedback(await idOf('dev'), 'DEV P', null, 'quiz-fun');
  assert.equal(dev.feedback_done, true);
  assert.deepEqual(ids(dev), ['poster', 'quiz-fun', 'workshop-core']);
  assert.deepEqual(ids(await claim(await idOf('dev'), 'DEV P')), ['poster', 'quiz-fun', 'workshop-core']);

  // two-day pass: exactly the events chosen
  const eli = await feedback(await idOf('eli'), 'ELI M', 'eli');
  assert.deepEqual(eli.passes, ['twoday']);
  assert.deepEqual(ids(eli), ['gaming', 'paper', 'poster', 'quiz-fun', 'workshop-core', 'workshop-track-2']);

  // exclusive pass: every event except the hackathon
  const fay = await feedback(await idOf('fay'), 'FAY T');
  assert.deepEqual(fay.passes, ['exclusive']);
  assert.equal(fay.events.length, 9);
  assert.ok(!ids(fay).includes('hackathon'));

  // hackathon pass: the hackathon only, for the leader and for team members
  assert.deepEqual(ids(await feedback(await idOf('asha'), 'ASHA R')), ['hackathon']);
  assert.deepEqual(ids(await feedback(await idOf('ben'), 'BEN K')), ['hackathon']);

  // hackathon pass and a fest pass together: both sets
  await rpc('ben', 'submit_registration', 'oneday', 1, null, null, ['paper', 'gaming']);
  const ben = await claim(await idOf('ben'), 'BEN K');
  assert.deepEqual(ben.passes, ['hackathon', 'oneday']);
  assert.deepEqual(ids(ben), ['gaming', 'hackathon', 'paper']);

  // no pass yet: no events, and no feedback form
  await rpc('rando', 'issue_optimus_id', 'RANDO Q', '9876543210', 'KPR');
  const rando = await claim(await idOf('rando'), 'RANDO Q');
  assert.deepEqual(rando.passes, []);
  assert.deepEqual(rando.events, []);
  await fails(feedback(await idOf('rando'), 'RANDO Q'), /no registered pass/);
});

test('feedback: answers are checked, kept once, and only admins can read them', async () => {
  const id = await idOf('eli');
  await fails(rpc(null, 'submit_feedback', id, 'ELI M', 0, 'paper', 'a', 'b', 'yes'), /1 to 5 stars/);
  await fails(rpc(null, 'submit_feedback', id, 'ELI M', 4, 'paper', 'a', 'b', 'perhaps'), /recommend/);
  await fails(rpc(null, 'submit_feedback', id, 'ELI M', 4, 'paper', 'a', 'b', null), /recommend/);
  // every question is required (blank or only spaces does not count)
  await fails(rpc(null, 'submit_feedback', id, 'ELI M', 4, '', 'a', 'b', 'yes'), /favourite event/);
  await fails(rpc(null, 'submit_feedback', id, 'ELI M', 4, null, 'a', 'b', 'yes'), /favourite event/);
  await fails(rpc(null, 'submit_feedback', id, 'ELI M', 4, 'paper', '   ', 'b', 'yes'), /liked most/);
  await fails(rpc(null, 'submit_feedback', id, 'ELI M', 4, 'paper', 'a', '', 'yes'), /do better/);
  await fails(rpc(null, 'submit_feedback', id, 'ELI M', 4, 'paper', 'x'.repeat(1001), 'b', 'yes'), /under 1000/);
  // the favourite event must be a real event
  await fails(rpc(null, 'submit_feedback', await idOf('dev'), 'DEV P', 4, 'nope', 'a', 'b', 'yes'), /favourite event/);
  // a second answer does not replace the first
  await rpc(null, 'submit_feedback', id, 'ELI M', 1, 'gaming', 'changed', 'changed', 'no');

  await fails(rpc('asha', 'admin_list_feedback'), /Not allowed/);
  await fails(rpc(null, 'admin_list_feedback'), /permission denied/);
  await fails(as(null, 'select * from public.feedback'), /permission denied/);
  await fails(as('eli', 'select * from public.feedback'), /permission denied/);
  const rows = await rpc('admin', 'admin_list_feedback');
  const eli = rows.find((r) => r.optimus_id === id);
  assert.equal(eli.name, 'ELI M');
  assert.equal(eli.rating, 5);
  assert.equal(eli.liked, 'The workshops');
  assert.equal(eli.recommend, 'yes');
  assert.deepEqual(eli.passes, ['twoday']);
  assert.equal(eli.events.length, 6);
  assert.equal(rows.find((r) => r.name === 'DEV P').best_event, 'quiz-fun');
});

test('certificate templates: one per event, anyone can read them, only admins can change them', async () => {
  assert.equal(await rpc(null, 'certificate_template', 'paper'), null);
  const img = 'data:image/png;base64,iVBORw0KGgo=';
  const layout = { name: { show: true, x: 50, y: 48, size: 6, color: '#111111' } };
  await fails(rpc('asha', 'admin_save_certificate_template', 'paper', img, layout), /Not allowed/);
  await fails(rpc(null, 'admin_save_certificate_template', 'paper', img, layout), /permission denied/);
  await fails(rpc('admin', 'admin_save_certificate_template', 'nope', img, layout), /Unknown event/);
  await fails(rpc('admin', 'admin_save_certificate_template', 'paper', 'http://evil.test/x.png', layout), /PNG, JPG or WebP/);
  await fails(rpc('admin', 'admin_save_certificate_template', 'paper', 'data:image/png;base64,' + 'A'.repeat(6000000), layout), /too large/);
  await rpc('admin', 'admin_save_certificate_template', 'paper', img, layout);
  await rpc('admin', 'admin_save_certificate_template', 'gaming', img, layout);
  const t = await rpc(null, 'certificate_template', 'paper');
  assert.equal(t.image, img);
  assert.deepEqual(t.layout, layout);
  assert.equal(await rpc(null, 'certificate_template', 'poster'), null);
  await fails(rpc(null, 'admin_certificate_templates'), /permission denied/);
  assert.deepEqual((await rpc('admin', 'admin_certificate_templates')).map((r) => r.event_id), ['gaming', 'paper']);
  await fails(as(null, 'select * from public.certificate_templates'), /permission denied/);
  await fails(rpc('asha', 'admin_delete_certificate_template', 'paper'), /Not allowed/);
  await rpc('admin', 'admin_delete_certificate_template', 'paper');
  assert.equal(await rpc(null, 'certificate_template', 'paper'), null);
  assert.ok(await rpc(null, 'certificate_template', 'gaming'));
});

test('running the schema again moves an old single template onto every event', async () => {
  await db.exec(`create table public.certificate_template (id int primary key, image text not null, layout jsonb not null, updated_by text, updated_at timestamptz not null default now());
                 insert into public.certificate_template values (1, 'data:image/png;base64,OLD', '{}', 'a@b', now())`);
  await db.exec(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  assert.equal((await rpc(null, 'certificate_template', 'poster')).image, 'data:image/png;base64,OLD');
  assert.equal((await rpc(null, 'certificate_template', 'gaming')).image, 'data:image/png;base64,iVBORw0KGgo=');   // kept
  assert.equal((await db.query(`select to_regclass('public.certificate_template') as t`)).rows[0].t, null);
});

test('10 events: one workshop per day, and a dropped event is cleaned out when the schema runs again', async () => {
  const rows = (await db.query(`select id, title, kind, day from public.events order by id`)).rows;
  assert.equal(rows.length, 10);
  assert.deepEqual(rows.filter((r) => r.kind === 'workshop').map((r) => [r.id, r.day]), [['workshop-core', 0], ['workshop-track-2', 1]]);
  assert.equal(rows.find((r) => r.id === 'photography').title, 'Photography');
  // an old database that still has Workshop Track 3, with a booking and a coordinator on it
  await db.exec(`insert into public.events (id, title, kind, day, code) values ('workshop-track-3', 'Workshop - Track 3', 'workshop', 0, 'W3');
                 insert into public.bookings select registration_id, user_id, 'workshop-track-3' from public.bookings where event_id = 'paper' limit 1;
                 update public.staff set event_ids = '{quiz-fun,workshop-track-3}' where email = 'quiz@kpr.test'`);
  await db.exec(readFileSync(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  assert.equal((await db.query(`select count(*)::int n from public.events where id = 'workshop-track-3'`)).rows[0].n, 0);
  assert.equal((await db.query(`select count(*)::int n from public.bookings where event_id = 'workshop-track-3'`)).rows[0].n, 0);
  assert.deepEqual((await db.query(`select event_ids from public.staff where email = 'quiz@kpr.test'`)).rows[0].event_ids, ['quiz-fun']);
});

test('overall coordinators: only the super admin can save them; other admins still edit the rest of the site', async () => {
  const row = (id) => `insert into public.event_overrides (id, data) values ('${id}', '{"x":1}') on conflict (id) do update set data = excluded.data`;
  if (!users.sanjai) await addUser('sanjai', 'work.sanjai26@gmail.com');   // the super admin
  await fails(as('admin', row('site:coordinators')), /row-level security/);
  await as('admin', row('site:social'));                                  // other site content: any admin
  await as('sanjai', row('site:coordinators'));
  await as('admin', `delete from public.event_overrides where id = 'site:coordinators'`);   // silently nothing for an admin
  assert.equal((await db.query(`select count(*)::int n from public.event_overrides where id = 'site:coordinators'`)).rows[0].n, 1);
  await as('sanjai', `delete from public.event_overrides where id = 'site:coordinators'`);
  assert.equal((await db.query(`select count(*)::int n from public.event_overrides where id = 'site:coordinators'`)).rows[0].n, 0);
  // everyone can still read them (the site shows them)
  await as('sanjai', row('site:coordinators'));
  assert.equal((await as(null, `select id from public.event_overrides where id = 'site:coordinators'`)).length, 1);
});

test('gallery: everyone can see it, only admins change it; the grid never carries the large images', async () => {
  const thumb = 'data:image/webp;base64,THUMB', image = 'data:image/webp;base64,' + 'I'.repeat(2000);
  assert.deepEqual(await rpc(null, 'gallery_list'), []);
  await fails(rpc('asha', 'admin_gallery_add', thumb, image, 'x', 'y'), /Not allowed/);
  await fails(rpc(null, 'admin_gallery_add', thumb, image, 'x', 'y'), /permission denied/);
  await fails(rpc('admin', 'admin_gallery_add', 'http://evil.test/x.png', image, '', ''), /JPG, PNG or WebP/);
  await fails(rpc('admin', 'admin_gallery_add', thumb, 'data:image/webp;base64,' + 'A'.repeat(2500001), '', ''), /too large/);
  const a = (await rpc('admin', 'admin_gallery_add', thumb, image, '  Hackathon night  ', 'Hackathon')).id;
  const b = (await rpc('admin', 'admin_gallery_add', thumb, image, 'Workshop', '')).id;
  let list = await rpc(null, 'gallery_list');
  assert.deepEqual(list.map((p) => p.id), [a, b]);
  assert.equal(list[0].caption, 'Hackathon night');
  assert.equal(list[0].tag, 'Hackathon');
  assert.ok(!('image' in list[0]));                          // previews only
  assert.equal(await rpc(null, 'gallery_photo', a), image);   // the large one on demand
  await fails(as(null, 'select * from public.gallery_photos'), /permission denied/);
  // edit, reorder, delete: admins only
  await fails(rpc('asha', 'admin_gallery_update', a, 'z', ''), /Not allowed/);
  await rpc('admin', 'admin_gallery_update', a, 'Opening night', 'Hackathon');
  await fails(rpc('asha', 'admin_gallery_reorder', [b, a]), /Not allowed/);
  await rpc('admin', 'admin_gallery_reorder', [b, a]);
  list = await rpc(null, 'gallery_list');
  assert.deepEqual(list.map((p) => p.id), [b, a]);
  assert.equal(list[1].caption, 'Opening night');
  await fails(rpc('asha', 'admin_gallery_delete', a), /Not allowed/);
  await rpc('admin', 'admin_gallery_delete', a);
  await rpc('admin', 'admin_gallery_delete', b);
  assert.deepEqual(await rpc(null, 'gallery_list'), []);      // empty again: the site hides the section
});

test('accommodation survey: ID and name checked, one answer per person that can change, admins see it', async () => {
  const id = await idOf('cara');
  const send = (need, nights, room, name = 'CARA S') => rpc(null, 'submit_stay_survey', id, name, need, nights, room);
  assert.equal((await rpc(null, 'stay_answer', id, 'CARA S')).answer, null);
  await fails(send(true, ['feb5'], 'women', 'CARA X'), /do not belong to the same participant/);
  await fails(send(null, [], null), /need accommodation/);
  await fails(send(true, ['feb5'], 'mixed'), /men's or women's/);
  // rooms are for the night of Feb 5 only, whatever nights are sent
  let r = await send(true, ['feb4', 'feb6'], 'women');
  assert.deepEqual(r.answer.nights, ['feb5']);
  assert.equal(r.answer.room, 'women');
  // works before the fest (no certificate date gate) and the answer can be changed
  r = await send(false, ['feb5'], 'women');
  assert.equal(r.answer.need, false);
  assert.deepEqual(r.answer.nights, []);
  assert.equal(r.answer.room, null);
  await send(true, [], 'women');
  await fails(as(null, 'select * from public.stay_survey'), /permission denied/);
  await fails(rpc('asha', 'admin_list_stay'), /Not allowed/);
  const list = await rpc('admin', 'admin_list_stay');
  assert.equal(list.length, 1);
  assert.equal(list[0].optimus_id, id);
  assert.deepEqual(list[0].nights, ['feb5']);
});

test('food survey: ID and name checked, one answer per person that can change, admins see it', async () => {
  const id = await idOf('ben');
  assert.equal((await rpc(null, 'food_answer', id, 'BEN K')).answer, null);
  await fails(rpc(null, 'submit_food_survey', id, 'BEN X', true), /do not belong to the same participant/);
  await fails(rpc(null, 'submit_food_survey', id, 'BEN K', null), /food token/);
  assert.equal((await rpc(null, 'submit_food_survey', id, 'BEN K', true)).answer.need, true);
  assert.equal((await rpc(null, 'submit_food_survey', id, 'BEN K', false)).answer.need, false);
  await rpc(null, 'submit_food_survey', id, 'BEN K', true);
  await fails(as(null, 'select * from public.food_survey'), /permission denied/);
  await fails(rpc('asha', 'admin_list_food'), /Not allowed/);
  const list = await rpc('admin', 'admin_list_food');
  assert.equal(list.length, 1);
  assert.equal(list[0].need, true);
  assert.ok(list[0].passes.includes('hackathon'));   // ben is on a hackathon team
});

test('site switches: anyone reads them, only admins flip them; closed registrations are refused', async () => {
  assert.deepEqual(await rpc(null, 'site_status'), { maintenance: false, registrations_open: true });
  await fails(rpc(null, 'admin_set_site_flag', 'maintenance', true), /permission denied/);
  await fails(rpc('asha', 'admin_set_site_flag', 'maintenance', true), /Not allowed/);
  await fails(rpc('admin', 'admin_set_site_flag', 'something_else', true), /Unknown setting/);
  assert.equal((await rpc('admin', 'admin_set_site_flag', 'maintenance', true)).maintenance, true);
  assert.equal((await rpc(null, 'site_status')).maintenance, true);
  assert.equal((await rpc('admin', 'admin_set_site_flag', 'maintenance', false)).maintenance, false);
  // closing registrations: participants are refused, the switch reopens them
  assert.equal((await rpc('admin', 'admin_set_site_flag', 'registrations_closed', true)).registrations_open, false);
  await fails(rpc('cara', 'submit_registration', 'oneday', 0, null, null, ['poster']), /Registrations are closed/);
  assert.equal((await rpc('admin', 'admin_set_site_flag', 'registrations_closed', false)).registrations_open, true);
});
